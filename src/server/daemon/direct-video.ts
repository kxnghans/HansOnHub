import { chromium, type Browser, type Page } from "playwright-core";
import { decodeTakeoverStreamPacket, encodeTakeoverStreamPacket, WEBRTC_MAX_SDP_BYTES } from "@hansonhub/contracts/relay-protocol";
import {discoverBrowser} from "../../browser/discovery";

// One opt-in encoder per daemon. Never expose signaling, frames or the peer to a visited page.
let inUse = false;
interface VideoPage extends Window {
  peer: RTCPeerConnection;
  draw: (url: string) => Promise<void>;
}
async function offerVideo() {
  const target = window as unknown as VideoPage;
  const pc = target.peer = new RTCPeerConnection({iceServers:[]});
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d",{alpha:false})!;
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  track.contentHint = "motion";
  pc.addTransceiver(track,{direction:"sendonly",streams:[stream]});
  target.draw = async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    context.drawImage(image,0,0);
    track.requestFrame();
  };
  await pc.setLocalDescription(await pc.createOffer());
  if (pc.iceGatheringState !== "complete") await new Promise<void>(resolve => {
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") resolve(); };
  });
  return pc.localDescription!.sdp;
}

export function directVideo(signal:(message:string)=>void) {
  if (inUse) return;
  inUse = true;
  let browser:Browser | undefined, page:Page | undefined;
  let closed = false, answered = false, ready = false, drawing = false;
  let latest:string | undefined;
  const timer = setTimeout(close, 12000);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    latest = undefined;
    if (browser) void browser.close().catch(() => {}).finally(() => { inUse = false; });
    try { signal(JSON.stringify({type:"video_end"})); } catch { /* viewer left */ }
  }
  async function start() {
    try {
      browser = await chromium.launch({executablePath:discoverBrowser()?.executablePath,timeout:8000});
      if (closed) { await browser.close(); inUse = false; return; }
      browser.on("disconnected", close);
      page = await browser.newPage();
      const sdp = await page.evaluate(offerVideo);
      if (!closed) signal(JSON.stringify({type:"video_offer",sdp}));
    } catch { if (!browser) inUse = false; close(); }
  }
  async function draw() {
    if (drawing || !page || closed) return;
    drawing = true;
    try {
      while (latest && !closed) {
        const url = latest;
        latest = undefined;
        await page.evaluate(data => (window as unknown as VideoPage).draw(data), url);
      }
    } catch { close(); } finally { drawing = false; }
  }
  void start();
  return {
    close,
    answer(sdp:unknown) {
      // Only the viewer initiates ICE checks. Never accept remote network candidates.
      if (!page || closed || answered || typeof sdp !== "string" || sdp.length > WEBRTC_MAX_SDP_BYTES ||
          /candidate:|ice-servers|\0/i.test(sdp) || !sdp.startsWith("v=0")) return close();
      answered = true;
      void page.evaluate(data => (window as unknown as VideoPage).peer.setRemoteDescription({type:"answer",sdp:data}),sdp)
        .catch(close);
    },
    playing() { if (answered && !closed) {ready = true; clearTimeout(timer);} },
    packet(bytes:ArrayBuffer) {
      if (!answered || closed) return bytes;
      const decoded = decodeTakeoverStreamPacket(bytes);
      if (!decoded?.imageBytes.length) return bytes;
      const mime = decoded.header.mimeType === "image/webp" ? "image/webp" : "image/jpeg";
      latest = "data:" + mime + ";base64," + Buffer.from(decoded.imageBytes).toString("base64");
      void draw();
      // Preserve the authenticated metadata, generation checks, and viewer ACK window.
      return ready ? encodeTakeoverStreamPacket(decoded.header,new Uint8Array()).buffer : bytes;
    },
  };
}
