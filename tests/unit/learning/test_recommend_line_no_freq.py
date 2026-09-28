"""RF-2018: freq is a RANKING signal, not a persisted record.

User instruction (verbatim): "a informacao 'freq', de frequencia, anteriormente exibida, nao precisa
mais sequer ser registrada (a menos que tenha uso efetivo no unsupervised learning atual)...".

The effective use is the ranker (RF-2007 tie-break + intent-bucket confidence), which happens in
memory while recommendations are built. Nothing downstream reads `recommendations.json`'s `freq`
(the TS renderer only consumes rank/score/text/body_zstd_b64), so the wire record drops it.
"""
from src.python.learning.recommend import _serialize_line


def test_t_freq_01_wire_line_does_not_persist_freq():
    line = _serialize_line({"rank": 1, "score": 7.5, "text": "do the thing", "freq": 3,
                            "action_id": None})
    assert "freq" not in line, line


def test_t_freq_02_wire_line_keeps_rank_score_text_action_id():
    line = _serialize_line({"rank": 2, "score": 9.0, "text": "body", "freq": 4,
                            "action_id": 77})
    assert line["rank"] == 2
    assert line["score"] == 9.0
    assert line["text"] == "body"
    assert line["action_id"] == 77
    assert "freq" not in line
