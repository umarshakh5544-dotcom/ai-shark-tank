import json
import os
import sqlite3
from datetime import datetime, timezone
from io import BytesIO
from flask import Flask, jsonify, render_template, request, send_file

from sharks.ai_engine import analyze_idea, ask_shark_followup, compare_ideas

try:
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    REPORTLAB_AVAILABLE = True
except ImportError:
    REPORTLAB_AVAILABLE = False

app = Flask(__name__)
DB_PATH = os.path.join(os.path.dirname(__file__), "database.db")


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS pitches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                idea TEXT NOT NULL,
                overall_score INTEGER NOT NULL,
                verdict_label TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                chats_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            )
            """
        )
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(pitches)").fetchall()]
        if "chats_json" not in cols:
            conn.execute("ALTER TABLE pitches ADD COLUMN chats_json TEXT NOT NULL DEFAULT '{}'")
        conn.commit()


init_db()


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/history", methods=["GET"])
def history():
    q = (request.args.get("q") or "").strip().lower()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, idea, overall_score, verdict_label, created_at FROM pitches ORDER BY id DESC LIMIT 50"
        ).fetchall()
    items = [dict(r) for r in rows]
    if q:
        items = [x for x in items if q in x["idea"].lower() or q in x["verdict_label"].lower()]
    return jsonify({"history": items[:20]})


@app.route("/history/<int:pitch_id>", methods=["GET"])
def history_detail(pitch_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM pitches WHERE id = ?", (pitch_id,)).fetchone()
    if not row:
        return jsonify({"error": "Pitch not found"}), 404
    data = json.loads(row["payload_json"])
    data["id"] = row["id"]
    data["idea"] = row["idea"]
    data["created_at"] = row["created_at"]
    data["chat_threads"] = json.loads(row["chats_json"] or "{}")
    return jsonify(data)


@app.route("/history/<int:pitch_id>", methods=["DELETE"])
def delete_history(pitch_id: int):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM pitches WHERE id = ?", (pitch_id,))
        conn.commit()
    if cur.rowcount == 0:
        return jsonify({"error": "Pitch not found."}), 404
    return jsonify({"deleted": pitch_id})


@app.route("/followup", methods=["POST"])
def followup():
    data = request.get_json(silent=True) or {}
    pitch_id = data.get("pitch_id")
    shark_key = (data.get("shark_key") or "").strip().lower()
    question = (data.get("question") or "").strip()

    if not pitch_id or shark_key not in {"finance", "marketing", "technology"} or not question:
        return jsonify({"error": "pitch_id, valid shark_key, and question are required."}), 400

    with get_db() as conn:
        row = conn.execute(
            "SELECT idea, payload_json, chats_json FROM pitches WHERE id = ?",
            (pitch_id,),
        ).fetchone()
    if not row:
        return jsonify({"error": "Pitch not found."}), 404

    try:
        evaluation = json.loads(row["payload_json"])
        result = ask_shark_followup(row["idea"], evaluation, shark_key, question)

        chats = json.loads(row["chats_json"] or "{}")
        thread = chats.setdefault(shark_key, [])
        thread.append({"role": "user", "sender": "You", "text": question})
        thread.append({"role": "shark", "sender": result["shark_name"], "text": result["reply"]})

        with get_db() as conn:
            conn.execute(
                "UPDATE pitches SET chats_json = ? WHERE id = ?",
                (json.dumps(chats), pitch_id),
            )
            conn.commit()

        return jsonify(result)
    except Exception as exc:
        print("FOLLOWUP ERROR:", str(exc))
        return jsonify({"error": "Follow-up failed. Check terminal."}), 500


@app.route("/compare", methods=["POST"])
def compare():
    data = request.get_json(silent=True) or {}
    idea_a = (data.get("idea_a") or "").strip()
    idea_b = (data.get("idea_b") or "").strip()
    if not idea_a or not idea_b:
        return jsonify({"error": "Both Idea A and Idea B are required."}), 400
    try:
        return jsonify(compare_ideas(idea_a, idea_b))
    except Exception as exc:
        print("COMPARE ERROR:", str(exc))
        return jsonify({"error": "Comparison failed. Check terminal."}), 500


@app.route("/analyze", methods=["POST"])
def analyze():
    data = request.get_json(silent=True) or {}
    idea = (data.get("idea") or "").strip()
    if not idea:
        return jsonify({"error": "Enter your idea"}), 400

    try:
        evaluation = analyze_idea(idea)
        created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        empty_chats = {"finance": [], "marketing": [], "technology": []}

        with get_db() as conn:
            cur = conn.execute(
                """
                INSERT INTO pitches (idea, overall_score, verdict_label, payload_json, chats_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    idea,
                    evaluation["overall_score"],
                    evaluation["verdict_label"],
                    json.dumps(evaluation),
                    json.dumps(empty_chats),
                    created_at,
                ),
            )
            conn.commit()
            pitch_id = cur.lastrowid

        evaluation["id"] = pitch_id
        evaluation["idea"] = idea
        evaluation["created_at"] = created_at
        evaluation["chat_threads"] = empty_chats
        return jsonify(evaluation)
    except Exception as exc:
        print("GEMINI ERROR:", str(exc))
        return jsonify({"error": "AI request failed. Check terminal."}), 500


@app.route("/report/<int:pitch_id>/pdf", methods=["GET", "POST"])
def download_pdf(pitch_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM pitches WHERE id = ?", (pitch_id,)).fetchone()
    if not row:
        return jsonify({"error": "Report not found"}), 404

    payload = json.loads(row["payload_json"])
    req_data = request.get_json(silent=True) or {}
    chats = req_data.get("chat_threads") or json.loads(row["chats_json"] or "{}")
    comparison = req_data.get("comparison")

    buf = BytesIO()
    if not REPORTLAB_AVAILABLE:
        return jsonify({"error": "reportlab not installed"}), 500

    c = canvas.Canvas(buf, pagesize=letter)
    _, height = letter
    y = height - 48

    def write_line(text: str, size: int = 10, gap: int = 14) -> None:
        nonlocal y
        safe = " ".join(str(text or "").split())
        while safe:
            if y < 56:
                c.showPage()
                y = height - 48
            c.setFont("Helvetica", size)
            c.drawString(42, y, safe[:102])
            safe = safe[102:]
            y -= gap

    write_line("AI SHARK TANK — COMPLETE MERGED REPORT", size=15, gap=22)
    write_line(f"Pitch #{pitch_id} | Score: {payload.get('overall_score')}/100 ({payload.get('verdict_label')})", size=11, gap=18)
    write_line(f"Idea: {row['idea']}", size=10, gap=18)
    write_line(f"Recommendation: {payload.get('recommendation', '')}", size=10, gap=20)

    write_line("=== PAGE 1 & 2: SHARKS REVIEW & BREAKDOWN ===", size=12, gap=18)
    for s in payload.get("sharks", []):
        write_line(f"{s['name']} — {s['score']}/100 | Risk: {s['risk_level']} | Verdict: {s['verdict']}", size=10, gap=15)
        write_line(f"Summary: {s.get('summary', '')}", size=9, gap=14)
        for step in s.get("implementation_steps", []):
            write_line(f"  - Step: {step}", size=9, gap=13)
        for fail in s.get("top_3_failure_reasons", []):
            write_line(f"  - Risk: {fail}", size=9, gap=13)

    kit = payload.get("launch_kit") or {}
    if kit:
        write_line("=== LAUNCH KIT ===", size=12, gap=18)
        write_line(f"Headline: {kit.get('landing_page_headline', '')}", size=9, gap=14)
        write_line(f"CTA: {kit.get('landing_page_cta', '')}", size=9, gap=16)
        for step in kit.get("checklist_30_day", []):
            write_line(f"[ ] {step}", size=9, gap=13)

    if comparison:
        write_line("=== IDEA COMPARISON ===", size=12, gap=18)
        write_line(f"Winner: {comparison.get('winner', '')} ({comparison.get('idea_a_score')} vs {comparison.get('idea_b_score')})", size=9, gap=14)
        write_line(f"Why: {comparison.get('why_launch_first', '')}", size=9, gap=16)

    write_line("=== PAGE 3: LIVE SHARK TABLE CONVERSATIONS ===", size=12, gap=18)
    for key, label in [("finance", "Finance Shark"), ("marketing", "Marketing Shark"), ("technology", "Technology Shark")]:
        write_line(f"-- {label} --", size=10, gap=15)
        for msg in chats.get(key, []):
            write_line(f"{msg.get('sender', msg.get('role'))}: {msg.get('text', '')}", size=9, gap=13)

    c.save()
    buf.seek(0)
    return send_file(
        buf,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"ai_shark_tank_full_report_{pitch_id}.pdf",
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=False)
