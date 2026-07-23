import pytest
import asyncio
from unittest.mock import patch, MagicMock
from backend.new_files.auto_optimizer import _get_auto_optimize_flag

@pytest.mark.asyncio
async def test_get_auto_optimize_flag_default_true():
    # Test that it defaults to True when DB doesn't have the record
    with patch("backend.new_files.auto_optimizer.AsyncSessionLocal") as mock_session:
        # Create a fake mock that returns None
        mock_db = MagicMock()
        mock_execute = AsyncMock(return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None)))
        mock_db.execute = mock_execute
        
        # Async context manager mock setup
        mock_session.return_value.__aenter__.return_value = mock_db
        
        flag = await _get_auto_optimize_flag("fake_video_id")
        assert flag is True

# Helper for mocking async functions
class AsyncMock(MagicMock):
    async def __call__(self, *args, **kwargs):
        return super(AsyncMock, self).__call__(*args, **kwargs)
