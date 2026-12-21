"""Starting points for common kinds of systems.

The numbers are this repo's own assumptions, picked to be plausible and easy
to argue about, not facts about any real product. Change them in the UI and
see which results move: that sensitivity is the real lesson.
"""

from .estimator import Scenario

KB, MB = 1_000, 1_000_000

PRESETS: dict[str, Scenario] = {
    "social-feed": Scenario(
        name="Mạng xã hội dạng feed",
        daily_active_users=20e6, writes_per_user_per_day=1.5, reads_per_user_per_day=60,
        peak_factor=3, record_bytes=500, media_fraction=0.2, media_bytes=300 * KB,
        response_bytes=2 * KB, retention_years=3, replication_factor=3,
    ),
    "url-shortener": Scenario(
        name="Dịch vụ rút gọn URL",
        daily_active_users=5e6, writes_per_user_per_day=0.2, reads_per_user_per_day=4,
        peak_factor=4, record_bytes=300, response_bytes=300, retention_years=10,
        replication_factor=3, server_qps_capacity=5000,
    ),
    "chat": Scenario(
        name="Ứng dụng chat",
        daily_active_users=10e6, writes_per_user_per_day=40, reads_per_user_per_day=120,
        peak_factor=2.5, record_bytes=200, media_fraction=0.03, media_bytes=150 * KB,
        response_bytes=250, retention_years=2, replication_factor=3, server_qps_capacity=2000,
    ),
    "video-sharing": Scenario(
        name="Chia sẻ video",
        daily_active_users=8e6, writes_per_user_per_day=0.01, reads_per_user_per_day=6,
        peak_factor=3, record_bytes=1 * KB, media_fraction=1, media_bytes=80 * MB,
        response_bytes=30 * MB, retention_years=5, replication_factor=3, cache_hot_fraction=0.05,
    ),
    "file-storage": Scenario(
        name="Lưu trữ và đồng bộ file",
        daily_active_users=3e6, writes_per_user_per_day=2, reads_per_user_per_day=3,
        peak_factor=2, record_bytes=400, media_fraction=1, media_bytes=2 * MB,
        response_bytes=2 * MB, retention_years=5, replication_factor=3, cache_hot_fraction=0.1,
    ),
}
