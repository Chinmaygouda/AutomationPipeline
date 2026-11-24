import sys
import os
import asyncio
import logging
from datetime import datetime, timezone

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.models.database import SyncSessionLocal, AsyncSessionLocal
from backend.models.models import Clip, InstagramAccount, InstagramPost, InstagramPostStatus
from backend.services.instagram_seo import generate_instagram_seo_sync
from backend.services.media_bridge import generate_staging_url
from backend.services.instagram_publisher import execute_instagram_publish_flow
import httpx

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("PublishReelTest")

CLIP_ID = "7619ab5b-b03d-4536-a0d1-f3f588fc17e7"
ACCOUNT_ID = "167df612-fdc3-414e-99cf-a89c21ac6c1f"

def main():
    print("=" * 70)
    print("STEP 1: LOAD CLIP AND ACCOUNT")
    print("=" * 70)
    with SyncSessionLocal() as session:
        clip = session.query(Clip).filter_by(id=CLIP_ID).first()
        if not clip:
            print(f"Error: Clip {CLIP_ID} not found in database.")
            return
        account = session.query(InstagramAccount).filter_by(id=ACCOUNT_ID).first()
        if not account:
            print(f"Error: InstagramAccount {ACCOUNT_ID} not found in database.")
            return

        print(f"Found Clip: '{clip.title}' (ID: {clip.id})")
        print(f"Local output: {clip.output_path}")
        print(f"Found Account: @{account.username} (IG User ID: {account.ig_user_id})")

    local_clip_path = os.path.join(os.path.dirname(__file__), "..", clip.output_path)
    if not os.path.exists(local_clip_path):
        print(f"Error: Video file does not exist at {local_clip_path}")
        return

    print("\n" + "=" * 70)
    print("STEP 2: RUN INSTAGRAM SEO OPTIMIZATION ENGINE")
    print("=" * 70)
    print("Analyzing video frames & generating curiosity hook, micro-CTA, and 3-tier hashtags...")

    ig_seo = generate_instagram_seo_sync(
        video_path=local_clip_path,
        transcript=clip.transcript_segment or "Mobility scooter in GTA 6 is the best vehicle",
        game_name="GTA 6",
        clip_index=1,
        start_seconds=clip.start_time or 0.0,
    )

    caption_to_use = ig_seo.get("full_caption") or clip.title
    print("\n[SEO Engine Output]")
    print(f"• Caption Hook: {ig_seo.get('caption_hook')}")
    print(f"• Dominant Action: {ig_seo.get('dominant_action')}")
    print(f"• Micro-CTA: {ig_seo.get('micro_cta')}")
    print(f"• 3-Tier Hashtags: {ig_seo.get('hashtags')}")
    print(f"• Full Assembled Caption:\n---\n{caption_to_use}\n---")

    print("\n" + "=" * 70)
    print("STEP 3: GENERATE SECURE MEDIA STAGING URL (NGROK)")
    print("=" * 70)
    staging_url = generate_staging_url(clip_id=CLIP_ID, expires_in_minutes=120)
    print(f"Staging URL: {staging_url}")

    # Verify reachability over ngrok
    print("Testing reachability of staging URL over ngrok...")
    try:
        r = httpx.get(staging_url, headers={"Range": "bytes=0-100", "User-Agent": "facebookexternalhit/1.1"}, timeout=10)
        print(f"Staging URL reachable! HTTP Status: {r.status_code} (Partial Content)")
        if r.status_code != 206:
            print(f"Warning: Expected 206, got {r.status_code}")
    except Exception as e:
        print(f"Error reaching staging URL: {e}")
        return

    print("\n" + "=" * 70)
    print("STEP 4: CREATE INSTAGRAM POST RECORD IN DATABASE")
    print("=" * 70)
    import uuid
    post_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    with SyncSessionLocal() as session:
        ig_post = InstagramPost(
            id=post_id,
            clip_id=CLIP_ID,
            account_id=ACCOUNT_ID,
            status=InstagramPostStatus.QUEUED.value,
            caption=caption_to_use,
            share_to_feed=True,
            media_bridge_url=staging_url,
            retry_count=0,
            created_at=now,
            updated_at=now,
        )
        session.add(ig_post)
        session.commit()
    print(f"Created InstagramPost record: {post_id} (Status: QUEUED)")

    print("\n" + "=" * 70)
    print("STEP 5: EXECUTE INSTAGRAM REELS PUBLISH FLOW")
    print("=" * 70)
    print("Calling Meta Graph API v21.0 to create container, poll processing, and publish Reel...")

    async def _publish():
        async with AsyncSessionLocal() as db:
            return await execute_instagram_publish_flow(db, post_id)

    published_post = asyncio.run(_publish())

    print("\n" + "=" * 70)
    print("STEP 6: PUBLISH RESULT & PERMALINK")
    print("=" * 70)
    print(f"Status: {published_post.status}")
    print(f"Instagram Media ID: {published_post.instagram_media_id}")
    print(f"Live Reel Permalink: {published_post.permalink}")

    print("\n" + "=" * 70)
    print("STEP 7: LIVE VERIFICATION ON META GRAPH API")
    print("=" * 70)
    with SyncSessionLocal() as session:
        acc = session.query(InstagramAccount).filter_by(id=ACCOUNT_ID).first()
        from backend.services.instagram_publisher import get_decrypted_access_token
        token = get_decrypted_access_token(acc)
        r = httpx.get(
            f"https://graph.facebook.com/v21.0/{published_post.instagram_media_id}",
            params={"fields": "id,caption,media_type,permalink,timestamp", "access_token": token},
            timeout=10,
        )
        if r.status_code == 200:
            live_data = r.json()
            print("Successfully verified live Reel on Instagram!")
            print(f"Media Type: {live_data.get('media_type')}")
            print(f"Timestamp: {live_data.get('timestamp')}")
            print(f"Public URL: {live_data.get('permalink')}")
        else:
            print(f"Verification query warning: {r.status_code} - {r.text}")

if __name__ == "__main__":
    main()

