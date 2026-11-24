import pytest
from backend.services.downloader import parse_ytdlp_progress_line, _dispatch_dl_progress


def test_parse_ytdlp_standard_progress():
    line = "[download]  45.2% of  234.56MiB at    3.12MiB/s ETA 00:30"
    res = parse_ytdlp_progress_line(line)
    assert res is not None
    assert res["percent"] == 45.2
    assert res["total_size"] == "234.56MiB"
    assert res["speed"] == "3.12MiB/s"
    assert res["eta"] == "00:30"
    assert "111.2 MB / 246.0 MB" in res["summary"]
    assert "45.2%" in res["summary"]
    assert "3.12MiB/s" in res["summary"]
    assert "ETA 00:30" in res["summary"]


def test_parse_ytdlp_gigabytes_progress():
    line = "[download]  12.5% of ~ 1.50GiB at   10.00MiB/s ETA 02:15"
    res = parse_ytdlp_progress_line(line)
    assert res is not None
    assert res["percent"] == 12.5
    assert "1.50GiB" in res["total_size"]
    assert "10.00MiB/s" in res["speed"]
    assert "12.5%" in res["summary"]
    assert "MB" in res["summary"]


def test_parse_ytdlp_completion():
    line = "[download] 100.0% of 150.00MiB at 12.00MiB/s ETA 00:00"
    res = parse_ytdlp_progress_line(line)
    assert res is not None
    assert res["percent"] == 100.0
    assert "157.3 MB / 157.3 MB" in res["summary"]
    assert "100.0%" in res["summary"]


def test_parse_ytdlp_non_download():
    assert parse_ytdlp_progress_line("[info] Extracting video metadata") is None
    assert parse_ytdlp_progress_line("Just some console output") is None


def test_dispatch_dl_progress_signatures():
    # 2-argument callback (percent, summary)
    received_2 = []
    def cb2(pct, summary):
        received_2.append((pct, summary))

    _dispatch_dl_progress(cb2, 50.0, "Downloading video... (50.0%)")
    assert len(received_2) == 1
    assert received_2[0] == (50.0, "Downloading video... (50.0%)")

    # 1-argument callback (percent)
    received_1 = []
    def cb1(pct):
        received_1.append(pct)

    _dispatch_dl_progress(cb1, 75.0, "Downloading video... (75.0%)")
    assert len(received_1) == 1
    assert received_1[0] == 75.0

    # None callback safely no-ops
    _dispatch_dl_progress(None, 10.0, "test")

