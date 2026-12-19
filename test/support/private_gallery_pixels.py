"""Headless WebKit regression for the real private gallery mount with fixture grants."""
import base64
import io
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright


def clip(color, extension):
    # A moving white bar makes frozen frames distinguishable from playable media.
    codec = (['libx264', '-movflags', 'faststart'] if extension == 'mp4'
             else ['libvpx-vp9', '-speed', '6'])
    with tempfile.NamedTemporaryFile(suffix='.' + extension) as output:
        subprocess.run([
            'ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i',
            f'color={color}:size=180x320:rate=24:duration=12',
            '-f', 'lavfi', '-i', 'color=white:size=20x320:rate=24:duration=12',
            '-filter_complex', 'overlay=x=80+65*sin(4*t):y=0',
            '-an', '-c:v', *codec, '-pix_fmt', 'yuv420p', '-g', '24', '-y', output.name], check=True)
        raw = Path(output.name).read_bytes()
        assert len(raw) > 1024
    return base64.b64encode(raw).decode()


def check(page, key):
    page.evaluate('key => window.show(key)', key)
    try:
        page.wait_for_function('window.ready && document.querySelectorAll("video").length === 1')
    except Exception:
        print(page.evaluate("Array.from(document.querySelectorAll('video'),v=>[v.error?.code,v.error?.message,v.readyState,v.paused,v.currentTime,v.style.opacity])"))
        raise
    clock = 'document.querySelector("video").currentTime'
    start = page.evaluate(clock)
    frames = []
    for offset in (0.12, 0.39, 0.68):
        page.wait_for_function(clock + ' > ' + str(start + offset))
        frame = Image.open(io.BytesIO(page.locator('main').screenshot())).convert('RGB')
        rgb = frame.resize((1, 1)).getpixel((0, 0))
        assert rgb[key] > 170 and rgb[1-key] < 95, (key, rgb)
        frames.append(frame)
    assert any(ImageChops.difference(frames[0], f).getbbox() for f in frames[1:])
    print('clip', key, 'start', round(start, 3), 'visible and moving')
    return start


def run(extension, width):
    assets = Path(__file__).resolve().parents[2] / 'build/web-preview'
    html = """<style>body{margin:0;background:black}main{width:360px;height:100vh;margin:auto}</style>
    <main></main><script id="hauau-firebase-release" type="application/json">{"options":{"projectId":"demo"}}</script>
    <script>
    window.privateHomeAvatar=()=>'private';
    window.hauauAvatarViewer=()=>JSON.stringify({project:'demo',uid:'owner',login:7});
    const scope=JSON.stringify(['demo','owner',7,'private','version']);
    </script><script src="/private-gallery-cache.js"></script><script>
    window.hauauPrivateGalleryConnection={owns:s=>s===scope,resume:()=>false};
    </script><script src="/avatar-playback-v1.js"></script><script src="/private-gallery-start.js"></script>
    <script>
    const files=Promise.all(['RED_DATA','GREEN_DATA'].map(async(s,i)=>{
      const args=[scope,'clip'+i,'g1','video/FORMAT',btoa('k'.repeat(32))];
      if (s) await hauauVideoWrite(...args,Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
      const bytes=await hauauVideoRead(...args);
      if(!bytes) throw Error('missing private video on disk');
      return URL.createObjectURL(new Blob([bytes],{type:'video/FORMAT'}));
    }));
    window.show=async key=>{
      window.release?.();
      window.ready=false;
      sessionStorage.setItem('hauau.privateGallery.connection.v1',JSON.stringify({scope,name:'fixture'}));
      window.release=hauauPrivateGalleryStart.mount(document.querySelector('main'),scope,'clip'+key,
        'g1',(await files)[key],true,{},()=>{},()=>{throw Error('decode')},()=>window.ready=true,null,true);
    };
    </script>""".replace('FORMAT', extension)
    cold = html.replace('RED_DATA', clip('red', extension)).replace('GREEN_DATA', clip('lime', extension))
    html = html.replace('RED_DATA', '').replace('GREEN_DATA', '')
    sources = {'https://fixture.invalid/': ('text/html', cold)}
    for name in ('avatar-playback-v1.js', 'private-gallery-cache.js', 'private-gallery-start.js'):
        sources['https://fixture.invalid/'+name] = ('application/javascript', (assets/name).read_text())

    def serve(route):
        payload = sources.get(route.request.url)
        if not payload:
            return route.abort()
        route.fulfill(content_type=payload[0], body=payload[1])

    with sync_playwright() as driver:
        browser = driver.webkit.launch(headless=True)
        page = browser.new_page(viewport={'width': width, 'height': 640})
        page.set_default_timeout(5000)
        page.route('https://fixture.invalid/**', serve)
        errors = []
        page.on('pageerror', lambda e: (print(str(e)), errors.append(str(e))))
        page.goto('https://fixture.invalid/')
        assert page.evaluate('avatarPlayback.desktopSafari')
        check(page, 0)
        # No fixture video bytes are delivered on reload or subsequent swipes.
        sources['https://fixture.invalid/'] = ('text/html', html)
        page.reload()
        assert check(page, 0) > .5
        check(page, 1)
        assert check(page, 0) > 1
        assert not errors, errors
        print('WebKit', browser.version, extension, width, 'PASS')
        browser.close()


if __name__ == '__main__':
    for fmt in ('mp4', 'webm'):
        for viewport in (360, 1200):
            run(fmt, viewport)
