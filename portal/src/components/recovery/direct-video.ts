export function receiveDirectVideo(send:(text:string)=>void, paint:(video:HTMLVideoElement)=>void) {
  const video = document.createElement("video");
  if (!video.requestVideoFrameCallback || typeof RTCPeerConnection === "undefined") return;
  video.muted = true;
  video.playsInline = true;
  const pc = new RTCPeerConnection({iceServers:[]});
  let closed = false, playing = false;
  let lastHash:unknown;
  let timeout:number | undefined = window.setTimeout(close,14000);
  function close() {
    if (closed) return;
    closed = true;
    window.clearTimeout(timeout);
    video.srcObject = null;
    pc.close();
    try { send('{"type":"video_stop"}'); } catch { /* WebSocket already closed */ }
  }
  function frame() {
    if (closed) return;
    if (!playing) { playing = true; send('{"type":"video_playing"}'); }
    window.clearTimeout(timeout);
    timeout = undefined;
    paint(video);
    video.requestVideoFrameCallback(frame);
  }
  pc.ontrack = event => {
    video.srcObject = new MediaStream([event.track]);
    video.requestVideoFrameCallback(frame);
    void video.play().catch(close);
  };
  pc.onconnectionstatechange = () => {
    if (["disconnected","failed","closed"].includes(pc.connectionState)) close();
  };
  send('{"type":"video_start"}');
  return {
    close,
    metadata(hash:unknown) {
      if (playing && !closed && hash && hash !== lastHash && timeout === undefined) timeout = window.setTimeout(close,3000);
      lastHash = hash;
    },
    async signal(raw:string) {
      if (closed) return;
      try {
        const msg = JSON.parse(raw);
        if (msg.type !== "video_offer" || typeof msg.sdp !== "string") return close();
        await pc.setRemoteDescription({type:"offer",sdp:msg.sdp});
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (!closed) send(JSON.stringify({type:"video_answer",sdp:answer.sdp}));
      } catch { close(); }
    },
  };
}
