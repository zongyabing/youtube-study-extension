(()=>{
 if(window.top!==window)return;
 let enabled=false;
 let id='',host=null,frame=null,visible=false,channelReady=false,captionAttempts=0,captionRequested=false,previousCaptionSignature='',navigationPending=false;
 let dock='right';try{dock=localStorage.getItem('yt-study-dock')==='bottom'?'bottom':'right';}catch(e){}
 const style=document.createElement('style');style.textContent=`
 #yt-english-study{position:fixed;box-sizing:border-box;left:16px;right:auto;width:calc(100vw - 32px);bottom:12px;height:47vh;border-radius:12px;overflow:hidden;z-index:2100;background:#fff;border-top:1px solid #d7dcd2;box-shadow:0 -3px 14px #0002;display:flex;flex-direction:column;font:13px system-ui;color:#334234}
 #yt-english-study header{height:27px;flex:0 0 27px;padding:0 12px;display:flex;align-items:center;justify-content:space-between;background:#f3f4ed}#yt-english-study button{font:12px system-ui;border:1px solid #d7dcd2;background:white;border-radius:4px;padding:2px 8px;color:#334234;cursor:pointer}
 #yt-english-study iframe{width:100%;flex:1;min-height:0;border:0;background:white}#yt-english-study.collapsed{height:30px}
 html.yt-study-open ytd-watch-flexy #player-container-outer{position:fixed!important;left:16px!important;top:64px!important;width:var(--study-video-width,calc(100vw - var(--study-reader-width,40vw) - 40px))!important;height:var(--study-video-height,calc(100vh - 200px))!important;max-height:none!important;min-height:150px!important;z-index:2000}
 html.yt-study-open ytd-watch-flexy #player-container-inner{position:relative!important;padding-top:0!important;height:100%!important;min-height:150px!important}
 html.yt-study-open #movie_player,html.yt-study-open #movie_player .html5-video-container{height:100%!important;width:100%!important}
 html.yt-study-open #movie_player video.html5-main-video{width:100%!important;height:100%!important;left:0!important;top:0!important;object-fit:contain!important;background:#000}
 /* The player can keep its pre-dock pixel width on the controls until
    the next window resize. Bound the bar to the resized video immediately. */
 html.yt-study-open #movie_player:not(.ytp-fullscreen) .ytp-chrome-bottom{
  left:12px!important;right:12px!important;width:auto!important
 }
 html.yt-study-open #movie_player:not(.ytp-fullscreen) .ytp-chrome-bottom :is(.ytp-chrome-controls,.ytp-progress-bar-container){
  max-width:100%!important;box-sizing:border-box
 }
 /* Hide recommendations only while studying; collapsing restores native browsing. */
 html.yt-study-open ytd-watch-flexy #secondary,
 html.yt-study-open ytd-watch-flexy #related,
 html.yt-study-open ytd-watch-next-secondary-results-renderer,
 html.yt-study-open .ytp-endscreen-content,
 html.yt-study-open .ytp-ce-element{display:none!important}
 html.yt-study-open ytd-watch-flexy #secondary,html.yt-study-open ytd-watch-flexy #below{visibility:hidden!important;pointer-events:none!important}
 html.yt-study-open ytd-watch-metadata #title{visibility:visible!important;pointer-events:auto!important;position:fixed!important;left:16px!important;bottom:var(--study-title-bottom,109px)!important;width:var(--study-video-width,calc(100vw - var(--study-reader-width,40vw) - 40px))!important;max-height:30px;overflow:hidden;z-index:2001;background:var(--yt-spec-base-background,#fff);margin:0!important}
 html.yt-study-open ytd-watch-metadata #title h1{font-size:15px!important;line-height:26px!important;margin:0!important}
 html.yt-study-open ytd-watch-metadata #top-row{visibility:visible!important;pointer-events:auto!important;position:fixed!important;left:16px!important;bottom:var(--study-actions-bottom,12px)!important;width:var(--study-video-width,calc(100vw - var(--study-reader-width,40vw) - 40px))!important;min-height:76px!important;max-height:94px!important;z-index:2001;background:var(--yt-spec-base-background,#fff);margin:0!important;display:flex!important;align-items:center!important;flex-wrap:wrap!important;gap:4px!important}
 html.yt-study-open ytd-watch-metadata #top-row #owner{min-width:0!important;margin-right:8px!important;flex:1 1 210px!important}
 html.yt-study-open ytd-watch-metadata #top-row #actions{margin:0!important;flex:1 1 auto!important;min-width:0!important}
 html.yt-study-open ytd-watch-metadata #top-row #avatar{width:32px!important;height:32px!important;margin-right:8px!important}
 html.yt-study-open ytd-watch-metadata #top-row #channel-name{font-size:13px!important}


 html[dark].yt-study-open ytd-watch-metadata #title,html[dark].yt-study-open ytd-watch-metadata #top-row{background:#0f0f0f!important;color:#f1f1f1!important}
 html:not([dark]).yt-study-open ytd-watch-metadata #title,html:not([dark]).yt-study-open ytd-watch-metadata #top-row{background:#fff!important;color:#0f0f0f!important}

 `;document.documentElement.append(style);
 function mountLayoutControls(shadow,header){
  const minWidth=27,maxWidth=60,preferred=40;
  const limit=value=>Math.max(minWidth,Math.min(maxWidth,value));
  // Widen an earlier narrow panel once. A later drag, even below 40%, wins.
  const widthKey='yt-study-reader-width-v2';
  let width=preferred;
  try{
   const old=Number(localStorage.getItem('yt-study-reader-width'));
   width=limit(Number(localStorage.getItem(widthKey))||Math.max(preferred,old));
  }catch{}
  const apply=()=>{document.documentElement.style.setProperty('--study-reader-width',width+'vw');alignPanel();};
  const save=()=>{try{localStorage.setItem(widthKey,String(width));}catch(e){}};
  const label=document.createElement('label');label.style.cssText='display:flex;align-items:center;gap:4px;margin-left:auto;font:11px system-ui';label.textContent='文稿宽度';const range=document.createElement('input');range.type='range';range.min=minWidth;range.max=maxWidth;range.value=width;range.setAttribute('aria-label','文稿宽度');range.style.cssText='width:clamp(42px,12vw,72px);accent-color:#285e49;cursor:pointer';range.oninput=()=>{width=Number(range.value);apply();};range.onchange=save;label.append(range);header.insertBefore(label,header.lastElementChild);
  const grip=document.createElement('div');grip.setAttribute('role','separator');grip.setAttribute('aria-label','左右拖动调整视频和文稿比例');grip.style.cssText='position:absolute;left:0;top:0;bottom:0;width:7px;cursor:ew-resize;z-index:4;touch-action:none;background:#e5e8de';shadow.append(grip);
  grip.onpointerdown=e=>{e.preventDefault();grip.setPointerCapture(e.pointerId);frame.style.pointerEvents='none';const move=ev=>{width=limit(Math.round((innerWidth-ev.clientX-12)/innerWidth*100));range.value=width;apply();};const done=()=>{frame.style.pointerEvents='';grip.removeEventListener('pointermove',move);grip.removeEventListener('pointerup',done);grip.removeEventListener('pointercancel',done);save();};grip.addEventListener('pointermove',move);grip.addEventListener('pointerup',done);grip.addEventListener('pointercancel',done);};apply();
 }
 function setDock(value){dock=value;try{localStorage.setItem('yt-study-dock',dock);}catch(e){}alignPanel();}
 function alignPanel(){if(!host)return;const bottom=dock==='bottom',h=Math.max(180,Math.min(Math.round(innerHeight*.47),innerHeight-370));
  host.style.left=visible&&bottom?'16px':'auto';host.style.right='12px';host.style.bottom='12px';host.style.width=visible?(bottom?'calc(100vw - 28px)':'var(--study-reader-width,40vw)'):'220px';host.style.top=visible&&!bottom?'64px':'auto';host.style.height=visible?(bottom?h:Math.max(180,innerHeight-76))+'px':'36px';host.style.zIndex='2147483000';
  const css=document.documentElement.style;css.setProperty('--study-video-width',bottom?'calc(100vw - 32px)':'calc(100vw - var(--study-reader-width,40vw) - 40px)');css.setProperty('--study-video-height',bottom?Math.max(150,innerHeight-h-220)+'px':'calc(100vh - 200px)');css.setProperty('--study-title-bottom',(bottom?h+121:109)+'px');css.setProperty('--study-actions-bottom',(bottom?h+24:12)+'px');
 }
 function mountDockControls(header,title){
  title.style.cssText='cursor:grab;user-select:none;touch-action:none;white-space:nowrap';title.title='拖动这里：移到右侧或下方松开';
  for(const [value,label] of [['right','靠右'],['bottom','置底']]){const button=document.createElement('button');button.textContent=label;button.className='dock-control';button.onclick=()=>setDock(value);header.insertBefore(button,header.lastElementChild);}
  title.onpointerdown=e=>{if(!visible)return;e.preventDefault();title.setPointerCapture(e.pointerId);title.style.cursor='grabbing';frame.style.pointerEvents='none';const move=ev=>setDock(ev.clientY>innerHeight*.65?'bottom':'right');const done=ev=>{move(ev);frame.style.pointerEvents='';title.style.cursor='grab';title.removeEventListener('pointermove',move);title.removeEventListener('pointerup',done);title.removeEventListener('pointercancel',done);};title.addEventListener('pointermove',move);title.addEventListener('pointerup',done);title.addEventListener('pointercancel',done);};
 }
 window.addEventListener('resize',alignPanel);
 function video(){return document.querySelector('#movie_player video')||document.querySelector('video');}
 function send(data){if(!chrome.runtime?.id)return;if(frame&&channelReady)frame.contentWindow.postMessage({channel:'youtube-study-state-v1',videoId:id,...data},new URL(chrome.runtime.getURL('/')).origin);}
// A read-only tap on the playing YouTube element. No microphone, tab capture,
// createMediaElementSource or player setting changes. stop() discards any tail.
function createLiveCapture({video, send}) {
  const hz = 16000, block = 1024, capacity = 48 * block; // 3.072 s / 96 KiB
  const events = ['playing', 'pause', 'ended', 'seeking', 'seeked', 'ratechange', 'emptied', 'waiting'];
  let timer = null, active = null;

  function isAd(el) {
    const player = el.closest('#movie_player');
    return !player || player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
  }
  function flush(s) {
    if (s.used >= hz && s.audible && s.end > s.start) {
      const pcm = s.used === capacity ? s.buffer.buffer : s.buffer.slice(0, s.used).buffer;
      send({type: 'live-pcm', start: s.start, end: s.end, sampleRate: hz, pcm});
    }
    s.buffer = null;
    s.used = 0;
    s.audible = false;
  }
  function release(keepTail = false) {
    const s = active;
    if (!s) return;
    active = null;
    if (s.tap) s.tap.onaudioprocess = null;
    if (s.stream) {
      s.stream.onaddtrack = null;
      for (const track of s.stream.getTracks()) track.stop();
    }
    for (const node of [s.source, s.tap, s.silent]) node?.disconnect();
    s.context?.close().catch(() => {});
    if (keepTail) flush(s);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    for (const event of events) document.removeEventListener(event, check, true);
    window.removeEventListener('pagehide', stop);
    release();
  }
  function fail(text) {
    stop();
    send({type: 'live-error', text});
  }

  function record(s, input) {
    if (s !== active) return;
    const v = s.el;
    if (v.seeking || isAd(v) || v !== video()) return release();
    if (v.paused || v.ended || v.readyState < 3 || v.playbackRate !== s.rate) return release(true);
    if (s.track.muted || s.track.readyState === 'ended') return;
    s.lastAudio = performance.now();
    // Count PCM samples between clock checks. currentTime is read on the
    // main thread, so callback jitter must not look like a playback-rate
    // change to the diarizer. A seek or a long interruption resets the clock.
    const frame = input.getChannelData(0);
    const end = v.currentTime, span = frame.length * s.rate / hz;
    if (!Number.isFinite(end) || end < 0) return release();
    const tolerance = Math.max(0.08, 0.16 * s.rate);
    if (s.end == null || Math.abs(end - s.end - span) > tolerance) {
      if (s.used) flush(s);
      s.end = Math.max(0, end - span);
      s.level = 0;
      s.quiet = null;
    }
    if (!s.used) {
      s.start = s.end;
      s.buffer = new Int16Array(capacity);
    }
    let power = 0;
    for (let i = 0; i < frame.length; ++i) {
      power += frame[i] * frame[i];
      const x = Math.max(-32768, Math.min(32767, Math.round(frame[i] * 32768)));
      s.buffer[s.used++] = x;
      if (x) s.audible = true;
    }
    // Use the existing voice tap only. A pause needs two quiet frames
    // following actual sound. Silence at startup is not a speech boundary.
    const level = Math.sqrt(power / frame.length);
    s.level = Math.max(level, s.level * .96);
    s.quiet = s.level > .008 && level < Math.min(.005, s.level * .08)
      ? s.quiet ?? end - span : null;
    s.sampleTime = end;
    // Slew at most 1 ms per 64 ms block. Adjacent intervals share an exact
    // boundary while slow differences between the two clocks are corrected.
    s.end += span + Math.max(-.001, Math.min(.001, (end - s.end - span) * .06));
    if (s.used >= capacity) flush(s);
  }

  function connect(s, track) {
    if (s !== active || track.kind !== 'audio' || s.track) {
      if (track !== s.track) track.stop(); // Discard the video track immediately.
      return;
    }
    try {
      s.track = track;
      // Web Audio handles anti-aliased resampling and the mono downmix.
      s.context = new AudioContext({sampleRate: hz});
      if (s.context.sampleRate !== hz) return fail('浏览器不支持 16 kHz 原声采样。');
      s.source = s.context.createMediaStreamSource(new MediaStream([track]));
      // A local processor works in the isolated content script without
      // injecting any page scripts or loading an external worklet.
      s.tap = s.context.createScriptProcessor(block, 1, 1);
      s.silent = s.context.createGain();
      s.silent.gain.value = 0;
      s.tap.onaudioprocess = event => record(s, event.inputBuffer);
      s.source.connect(s.tap);
      s.tap.connect(s.silent);
      s.silent.connect(s.context.destination);
      if (s.context.state === 'suspended') s.context.resume().catch(() => {
        if (s === active) fail('请先点击视频播放，再重试原声识别。');
      });
    } catch {
      fail('浏览器无法读取此音轨，原声识别不可用。');
    }
  }
  function check(event) {
    if (timer === null) return;
    const v = video();
    if (event && event.target !== v) return;
    if (!v || isAd(v) || v.seeking || event?.type === 'seeking' || event?.type === 'emptied') return release();
    if (active && active.el !== v) release();
    if (v.paused || v.ended || v.readyState < 3 || !(v.playbackRate > 0)) return release(true);
    if (active && (active.rate !== v.playbackRate || active.track?.readyState === 'ended')) release(true);
    if (active) {
      if (performance.now() - active.lastAudio > 5000) {
        fail(active.context?.state === 'suspended'
          ? '请先点击视频播放，再重试原声识别。' : '未收到视频音轨，原声识别不可用。');
      }
      return;
    }
    const capture = v.captureStream || v.webkitCaptureStream;
    if (!capture || typeof AudioContext === 'undefined') return fail('此浏览器不支持读取视频原声。');
    const s = active = {el: v, rate: v.playbackRate, used: 0, lastAudio: performance.now()};
    try {
      s.stream = capture.call(v);
      s.stream.onaddtrack = ({track}) => connect(s, track);
      for (const track of s.stream.getTracks()) connect(s, track);
    } catch {
      fail('无法读取此视频的原声，音轨可能受保护。');
    }
  }
  function start() {
    if (timer !== null) return;
    for (const event of events) document.addEventListener(event, check, true);
    window.addEventListener('pagehide', stop);
    timer = setInterval(check, 250); // Detect ad transitions and replaced players.
    check();
  }
  function quietSince(v) {
    const s = active;
    if (!s || s.el !== v || s.quiet == null || v.seeking || v.paused ||
        v.playbackRate !== s.rate || s.track.muted || s.track.readyState === 'ended' ||
        v.currentTime < s.sampleTime || v.currentTime - s.sampleTime > .12 * s.rate ||
        s.sampleTime - s.quiet < .11 * s.rate) return null;
    return s.quiet;
  }
  return {start, stop, quietSince};
}

// Single session per open reader. No audio or embeddings in the page or saved storage.
let voicePort=null,voiceReady=false,voiceTimeout,voiceRequested=false,inFlight=0;
const live=createLiveCapture({video,send(packet){
 if(!voicePort||!voiceReady||!enabled||!visible||!channelReady)return;
 if(packet.type==='live-error')return failVoice(packet.text);
 if(packet.type!=='live-pcm'||!(packet.pcm instanceof ArrayBuffer))return;
 if(inFlight>=3)return failVoice('本机识别超时，请点此重试。');
 const bytes=new Uint8Array(packet.pcm);
 let binary='';
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 try{
  voicePort.postMessage({videoId:id,pcm:btoa(binary),sampleRate:16000,start:packet.start,end:packet.end});
  if(!inFlight++)watchVoice();
 }catch{failVoice();}
}});
function watchVoice(){
 clearTimeout(voiceTimeout);
 voiceTimeout=setTimeout(()=>failVoice('本机识别超时，请点此重试。'),16000);
}
function endVoice(){
 live.stop();
 clearTimeout(voiceTimeout);
 const old=voicePort;
 voicePort=null;voiceReady=false;voiceRequested=false;inFlight=0;
 old?.disconnect();
}
function failVoice(text='无法连接本机分人模型，请点此重试。'){
 endVoice();
 send({type:'voice-error',text});
}
function beginVoice(){
 voiceRequested=true;
 if(!enabled||!visible||navigationPending||!id||!channelReady)return;
 if(voicePort){if(voiceReady)live.start();return;}
 try{
  const port=voicePort=chrome.runtime.connect({name:'study-speakers-v1'});
  port.onDisconnect.addListener(()=>{
   void chrome.runtime.lastError;
   if(voicePort===port)failVoice();
  });
  port.onMessage.addListener(msg=>{
   if(voicePort!==port)return;
   clearTimeout(voiceTimeout);
   if(msg.kind==='ready'){
    voiceReady=true;
    send({type:'voice-ready'});
    if(visible)live.start();
   }else if(msg.kind==='voices'){
    if(--inFlight>0)watchVoice();
    send({type:'voice-result',turns:msg.turns,start:msg.start,end:msg.end});
   }else failVoice('本机分人模型不可用，请点此重试。');
  });
  watchVoice();
  port.postMessage({mode:'speakers',videoId:id});
 }catch{failVoice();}
}
window.addEventListener('pagehide',endVoice);

 function readCaptions(){
  let rows=[...document.querySelectorAll('transcript-segment-view-model')].map(el=>({stamp:el.querySelector('.ytwTranscriptSegmentViewModelTimestamp')?.textContent.trim(),text:el.querySelector('[role="text"]')?.textContent.trim()}));
  if(!rows.length)rows=[...document.querySelectorAll('ytd-transcript-segment-renderer')].map(el=>({stamp:el.querySelector('.segment-timestamp')?.textContent.trim(),text:el.querySelector('.segment-text')?.textContent.trim()}));
  return rows.map(r=>({time:r.stamp?.split(':').reduce((s,n)=>s*60+Number(n),0),text:r.text})).filter(r=>Number.isFinite(r.time)&&r.text);
 }
 function captionSignature(rows){return JSON.stringify(rows.map(r=>[r.time,r.text]));}
 function requestCaptions(){
  const rows=readCaptions(),signature=captionSignature(rows);const pageId=document.querySelector('ytd-watch-flexy')?.getAttribute('video-id');
  if(!navigationPending&&(!pageId||pageId===id)&&rows.length&&signature!==previousCaptionSignature){captionRequested=false;send({type:'captions',rows,source:'YouTube native transcript',verifiedBinding:true});return;}
  if(captionAttempts++>12){captionRequested=false;send({type:'notice',text:'未能自动读取文字稿。可打开视频简介的「内容转文字／显示文字稿」后重试。'});return;}
  const button=[...document.querySelectorAll('button')].find(b=>/^(内容转文字|显示文字稿|顯示轉錄稿|Show transcript)$/i.test(b.textContent.trim()));
  if(button)button.click();else document.querySelector('#description-inline-expander #expand, #description #expand')?.click();
 }
 function navigate(){
  if(!enabled)return;
  const next=location.pathname==='/watch'?new URL(location.href).searchParams.get('v'):null;
  if(next===id)return;endVoice();if(id){const oldRows=readCaptions();if(oldRows.length)previousCaptionSignature=captionSignature(oldRows);}id=next;captionAttempts=0;captionRequested=false;host?.remove();host=frame=null;channelReady=false;document.documentElement.classList.remove('yt-study-open');if(!id)return;
  visible=false;host=document.createElement('section');host.id='yt-english-study';host.classList.add('collapsed');host.setAttribute('aria-label','YouTube 英文精读');const header=document.createElement('header'),title=document.createElement('span'),toggle=document.createElement('button');title.textContent='英文精读';toggle.textContent='展开文稿';toggle.onclick=()=>{visible=!visible;host.classList.toggle('collapsed',!visible);host.style.height=visible?'var(--study-height,47vh)':'30px';frame.hidden=!visible;if(!visible)live.stop();else if(voiceRequested)beginVoice();document.documentElement.classList.toggle('yt-study-open',visible);toggle.textContent=visible?'收起':'展开文稿';alignPanel();};header.append(title,toggle);frame=document.createElement('iframe');frame.title='英文精读文稿与练习';frame.hidden=true;frame.src=chrome.runtime.getURL(id==='jiHZqamCD8c'?'jobs-chunks.html':'study.html')+'?v='+encodeURIComponent(id)+'&title='+encodeURIComponent(document.querySelector('h1')?.textContent?.trim()||document.title.replace(/ - YouTube$/,''));const shadow=host.attachShadow({mode:'open'}),insideStyle=document.createElement('style');insideStyle.textContent=':host(.collapsed) label,:host(.collapsed) .dock-control,:host(.collapsed) [role=separator]{display:none!important}:host{container-type:inline-size}header{height:27px;flex:0 0 27px;padding:0 12px;gap:4px;display:flex;align-items:center;justify-content:space-between;background:#f3f4ed;font:13px system-ui;color:#334234}button{font:12px system-ui;border:1px solid #d7dcd2;background:white;border-radius:4px;padding:2px 8px;color:#334234;cursor:pointer}iframe{width:100%;height:calc(100% - 27px);border:0;background:white;display:block}iframe[hidden]{display:none}@media(max-width:1250px){header{padding:0 5px 0 10px;gap:2px;font-size:12px}button{padding-inline:4px}}@container(max-width:370px){header{padding:0 5px 0 10px;gap:2px;font-size:12px}header button{padding-inline:4px;white-space:nowrap}header input{width:46px!important}}@container(max-width:314px){:host(:not(.collapsed)) header>span{font-size:0}:host(:not(.collapsed)) header>span:before{content:"精读";font:12px system-ui}header label{font-size:0!important}}';shadow.append(insideStyle,header,frame);document.documentElement.append(host);mountLayoutControls(shadow,header);mountDockControls(header,title);frame.removeAttribute('srcdoc');const ownFrame=frame;new MutationObserver(()=>{if(ownFrame.hasAttribute('srcdoc'))ownFrame.removeAttribute('srcdoc');}).observe(ownFrame,{attributes:true,attributeFilter:['srcdoc']});visible=false;document.documentElement.classList.remove('yt-study-open');alignPanel();
 }

 // Toolbar activation is scoped to the current video; no panel is mounted on page load.
 chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id||message?.type!=='study-toggle-panel')return;
  if(enabled){endVoice();enabled=false;visible=false;host?.remove();host=frame=null;id='';channelReady=false;captionRequested=false;document.documentElement.classList.remove('yt-study-open');reply({open:false});return;}
  if(location.pathname!=='/watch'){reply({open:false});return;}
  enabled=true;id='';navigate();
  if(host&&!visible)host.shadowRoot.querySelector('header button:last-child').click();
  reply({open:!!host});
 });

 window.addEventListener('message',event=>{
  if(!frame||event.source!==frame.contentWindow||event.origin!==new URL(chrome.runtime.getURL('/')).origin||event.data?.channel!=='youtube-study-command-v1')return;
  const {action,value}=event.data,v=video();
  if(event.data.videoId!==id)return;
  if(action==='ready'){endVoice();channelReady=true;publishTime();return;}
  if(action==='voice-start'){beginVoice();return;}
  if(action==='voice-stop'){endVoice();return;}
  if(action==='auto-captions'){captionRequested=true;captionAttempts=0;requestCaptions();return;}
  if(action==='captions'){captionRequested=true;captionAttempts=0;requestCaptions();return;}
  if(!v)return;
  if(action==='seek'&&typeof value==='number'&&Number.isFinite(value))v.currentTime=Math.max(0,Math.min(Number.isFinite(v.duration)?v.duration:value,value));
  if(action==='play')v.play().catch(()=>send({type:'notice',text:'请点击 YouTube 播放按钮开始。'}));
  if(action==='pause')v.pause();
 });
 document.addEventListener('yt-navigate-start',()=>{endVoice();enabled=false;document.documentElement.classList.remove('yt-study-open');const rows=readCaptions();if(rows.length)previousCaptionSignature=captionSignature(rows);navigationPending=true;host?.remove();host=frame=null;channelReady=false;captionRequested=false;id='';});
 document.addEventListener('yt-navigate-finish',()=>{navigationPending=false;navigate();});
 // Keep layout maintenance off the low-latency playback clock.
 setInterval(()=>{if(!navigationPending)navigate();alignPanel();},250);
 // Only read tracks already active in the video. Never switch subtitles or
 // alter the user's language. Ignore cues without inline word timestamps.
 function wordCue(video){
  const tracks=video.textTracks;
  if(!tracks?.length)return null;
  for(const track of Array.from(tracks)){
   if(track.mode!=='showing'||!track.activeCues)continue;
   for(const cue of Array.from(track.activeCues)){
    if(typeof cue.text!=='string'||!/<(?:\d+:)?\d\d:\d\d\.\d{3}>/.test(cue.text))continue;
    let start=cue.startTime,used=0,prefix='',run=0;
    for(const m of cue.text.matchAll(/<((?:\d+:)?\d\d:\d\d\.\d{3})>/g)){
     prefix+=cue.text.slice(used,m.index);
     used=m.index+m[0].length;
     const at=m[1].split(':').reduce((a,b)=>a*60+Number(b),0);
     if(at>video.currentTime){used=cue.text.length;break;}
     run=prefix.length;
     start=at;
    }
    const visible=prefix+cue.text.slice(used);
    // A timestamp may introduce a whole phrase. Its last word has not
    // necessarily been spoken yet, so it cannot serve as a word onset.
    if(!/^\S+$/.test(visible.slice(run).replace(/<[^>]+>/g,'').trim()))continue;
    const text=visible.replace(/<[^>]+>/g,'').trim().slice(-140);
    if(text&&Number.isFinite(start))return {text,start};
   }
  }
  return null;
 }
 let lastStamp='',lastSent=0;
 function publishTime(event){
  if(navigationPending||!channelReady)return;
  const v=video();
  if(!v||(event&&event.target!==v))return;
  const player=document.querySelector('#movie_player');
  const ad=!!player&&(player.classList.contains('ad-showing')||player.classList.contains('ad-interrupting'));
  const stamp=[id,v.currentTime,v.paused,ad,visible,v.seeking].join('/');
  const now=performance.now();
  if(!event&&stamp===lastStamp&&now-lastSent<450)return;
  lastStamp=stamp;lastSent=now;
  const cc=!ad&&visible?player?.querySelector('.caption-window .captions-text'):null;
  const caption=cc?Array.from(cc.querySelectorAll('.caption-visual-line'),line=>line.textContent).join(' ')||cc.textContent:'';
  send({type:'time',time:v.currentTime,paused:v.paused,ad,caption:caption.slice(-240),
        quietSince:!ad&&visible?live.quietSince(v):null,
        wordCue:!ad&&visible?wordCue(v):null,
        seeking:v.seeking||event?.type==='seeked'});
 }
 for(const name of ['play','playing','pause','seeking','seeked','ratechange','waiting','ended','timeupdate'])document.addEventListener(name,publishTime,true);
 setInterval(()=>{if(channelReady&&visible&&!document.hidden)publishTime();},32);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)publishTime();});
 setInterval(()=>{if(channelReady&&captionRequested)requestCaptions();},1000);
 navigate();
})();
