import requests

BASE = 'http://localhost:8000'

def test_endpoints():
    results = []
    
    # 1. Clips list
    r = requests.get(f'{BASE}/api/clips?limit=5')
    results.append(('GET /api/clips', r.status_code, r.status_code == 200))
    clips = r.json() if r.status_code == 200 else []
    
    if clips:
        # Find a rendered clip that is ready for streaming
        rendered_clip = next((c for c in clips if c.get('duration', 0) > 0 and c.get('output_path') or c.get('status') == 'completed'), clips[0])
        clip_id = rendered_clip['id']
        # 2. Clip details
        r = requests.get(f'{BASE}/api/clips/{clip_id}')
        results.append((f'GET /api/clips/{clip_id[:8]}', r.status_code, r.status_code == 200))
        
        # 3. Clip Stream (Range)
        r = requests.get(f'{BASE}/api/clips/{clip_id}/stream', headers={'Range': 'bytes=0-1024'})
        results.append((f'GET /api/clips/{clip_id[:8]}/stream (Range)', r.status_code, r.status_code in (200, 206)))
        
        # 4. Clip Download
        r = requests.get(f'{BASE}/api/clips/{clip_id}/download', stream=True)
        results.append((f'GET /api/clips/{clip_id[:8]}/download', r.status_code, r.status_code == 200))
        
        # 5. Clip Thumbnail
        r = requests.get(f'{BASE}/api/clips/{clip_id}/thumbnail')
        results.append((f'GET /api/clips/{clip_id[:8]}/thumbnail', r.status_code, r.status_code in (200, 404)))
        
        # 6. Clip Variants
        r = requests.get(f'{BASE}/api/clips/{clip_id}/variants')
        results.append((f'GET /api/clips/{clip_id[:8]}/variants', r.status_code, r.status_code == 200))
    
    # 7. Channels
    r = requests.get(f'{BASE}/api/channels')
    results.append(('GET /api/channels', r.status_code, r.status_code == 200))
    
    # 8. YouTube Channels
    r = requests.get(f'{BASE}/api/youtube-channels')
    results.append(('GET /api/youtube-channels', r.status_code, r.status_code == 200))
    
    # 9. Publish Queue
    r = requests.get(f'{BASE}/api/publish/queue')
    results.append(('GET /api/publish/queue', r.status_code, r.status_code == 200))
    
    # 10. Publish Destinations
    r = requests.get(f'{BASE}/api/publish/destinations')
    results.append(('GET /api/publish/destinations', r.status_code, r.status_code == 200))
    
    # 11. Instagram accounts
    r = requests.get(f'{BASE}/api/instagram/accounts')
    results.append(('GET /api/instagram/accounts', r.status_code, r.status_code == 200))
    
    # 12. Livestream jobs & active streams
    r = requests.get(f'{BASE}/api/livestream/jobs')
    results.append(('GET /api/livestream/jobs', r.status_code, r.status_code == 200))
    r = requests.get(f'{BASE}/api/livestream/active')
    results.append(('GET /api/livestream/active', r.status_code, r.status_code == 200))
    
    # 13. Video list check (read-only safe check, never dispatches background jobs)
    r = requests.get(f'{BASE}/api/videos/')
    results.append(('GET /api/videos/ (Video catalog list)', r.status_code, r.status_code == 200))
    
    print('=== ENDPOINT VERIFICATION SUMMARY ===')
    all_pass = True
    for ep, status, passed in results:
        mark = 'PASS' if passed else 'FAIL'
        if not passed:
            all_pass = False
        print(f'[{mark}] {ep:50} -> HTTP {status}')
    print('=====================================')
    print('OVERALL VERIFICATION:', 'SUCCESS' if all_pass else 'FAILED')

if __name__ == '__main__':
    test_endpoints()
