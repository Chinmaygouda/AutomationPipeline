import pytest
from backend.new_files.performance_tracker import compute_view_score

def test_compute_view_score_zero_views():
    score = compute_view_score(view_count=0, like_count=0, comment_count=0)
    assert score == 0.0

def test_compute_view_score_high_engagement():
    # 10,000 views (log10(10001) ~ 4.0 pts)
    # 3,000 likes (30% ratio -> min(0.3, 0.3)*10 = 3.0 pts)
    # 2,000 comments (20% ratio -> min(0.2, 0.2)*10 = 2.0 pts)
    # Total ~ 9.0
    score = compute_view_score(view_count=10000, like_count=3000, comment_count=2000)
    assert score >= 8.5 and score <= 9.5

def test_compute_view_score_low_engagement():
    # 1,000 views (log10(1001) ~ 3.0 pts)
    # 10 likes (1% ratio -> 0.1 pts)
    # 0 comments (0 pts)
    # Total ~ 3.1
    score = compute_view_score(view_count=1000, like_count=10, comment_count=0)
    assert score >= 3.0 and score <= 3.5

def test_compute_view_score_viral():
    # 1,000,000 views (log10(1000001) ~ 6.0 pts, capped at 5.0)
    # 100,000 likes (10% ratio -> 1.0 pts)
    # 10,000 comments (1% ratio -> 0.1 pts)
    # Total ~ 6.1
    score = compute_view_score(view_count=1000000, like_count=100000, comment_count=10000)
    assert score >= 6.0 and score <= 7.0

def test_compute_view_score_max_cap():
    # Max viral
    score = compute_view_score(view_count=1000000, like_count=500000, comment_count=500000)
    assert score == 10.0
