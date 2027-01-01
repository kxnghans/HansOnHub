import { test, expect } from "bun:test";
import { chromium } from "playwright-core";
import { discoverBrowser } from "../../src/browser/discovery";
import { directVideo } from "../../src/server/daemon/direct-video";
import { receiveDirectVideo } from "../../portal/src/components/recovery/direct-video";
import { encodeTakeoverStreamPacket, decodeTakeoverStreamPacket } from "@hansonhub/contracts/relay-protocol";

test("direct video paints successive frames and falls back to WebSocket pixels", async () => {
  const browser = await chromium.launch({executablePath:discoverBrowser()?.executablePath});
  let stream:ReturnType<typeof directVideo>;
  try {
    const page = await browser.newPage();
    let playing = false;
    const samples:number[] = [];
    await page.exposeFunction("report", (value:number) => samples.push(value));
    await page.exposeFunction("send", (raw:string) => {
      const msg = JSON.parse(raw);
      if (msg.type === "video_answer") stream?.answer(msg.sdp);
      if (msg.type === "video_playing") {playing = true;stream?.playing();}
      if (msg.type === "video_stop") stream?.close();
    });
    await page.addScriptTag({content:`window.viewer = (${receiveDirectVideo.toString()})(window.send, video => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(video,0,0);
      window.report(ctx.getImageData(1,1,1,1).data[0]);
    })`});
    stream = directVideo(text => {
      if (!page.isClosed()) void page.evaluate(`window.viewer.signal(${JSON.stringify(text)})`).catch(()=>{});
    });
    expect(stream).toBeDefined();
    const packets = await Promise.all(["red","blue"].map(async color => {
      const data = await page.evaluate(c => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = c;
        ctx.fillRect(0,0,canvas.width,canvas.height);
        return canvas.toDataURL("image/jpeg");
      },color);
      return encodeTakeoverStreamPacket({type:"takeover_frame_push",mimeType:"image/jpeg"},Buffer.from(data.split(",")[1]!,"base64")).buffer;
    }));
    for (let i=0; i<180 && !samples.some(x=>x>180);i++) {
      stream!.packet(packets[0]!);
      await Bun.sleep(50);
    }
    expect(playing).toBe(true);
    expect(samples.some(x=>x>180)).toBe(true);
    samples.length=0;
    for (let i=0; i<35 && !samples.some(x=>x<60);i++) {
      const packet = stream!.packet(packets[1]!);
      expect(decodeTakeoverStreamPacket(packet)?.imageBytes.length).toBe(0);
      await Bun.sleep(60);
    }
    expect(samples.some(x=>x<60)).toBe(true);
    stream!.close();
    expect(stream!.packet(packets[0]!)).toBe(packets[0]!);
  } finally {stream?.close();await browser.close();}
}, 20000);
