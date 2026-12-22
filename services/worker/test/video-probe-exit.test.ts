import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
const probe = vi.hoisted(() => ({code: 1, output: "{}"}));
vi.mock("../src/ffmpeg-capability.js", () => ({detectFfmpegCapability: async () => ({ok:true, ffprobePath:"fixture-ffprobe"})}));
vi.mock("node:child_process", () => ({spawn: () => {
  const child = new EventEmitter() as EventEmitter & {stdout: EventEmitter; kill: () => boolean};
  child.stdout = new EventEmitter(); child.kill = () => true;
  queueMicrotask(() => {child.stdout.emit("data", probe.output); child.emit("close", probe.code);});
  return child;
}}));
import { parseVideoMetadata } from "../src/technical-metadata/video-parser.js";
describe("ffprobe output requires a successful process", () => {
  it("refuses parseable JSON from an unsuccessful probe", async () => {
    probe.code=1;probe.output='{"streams":[{"codec_type":"video","codec_name":"h264"}]}';
    expect((await parseVideoMetadata(Buffer.from("invalid"),"video/mp4")).parseResult).toBe("FAILED");
  });
  it("refuses malformed output even with exit zero", async () => {
    probe.code=0;probe.output='invalid';
    expect((await parseVideoMetadata(Buffer.from("fixture"),"video/mp4")).parseResult).toBe("FAILED");
  });
  it("retains successful audio/video metadata", async () => {
    probe.code=0;probe.output='{"streams":[{"codec_type":"video","codec_name":"h264","width":320,"height":180}],"format":{"duration":"1.5"}}';
    const result=await parseVideoMetadata(Buffer.from("fixture"),"video/mp4");
    expect(result.parseResult).toBe("OK");expect(result.videoCodec).toBe("h264");expect(result.widthPx).toBe(320);expect(result.durationMs).toBe(1500);
  });
});
