import { request, type ClientRequest } from "node:http";
import { randomUUID } from "node:crypto";

const socketPath = "/run/paperclip-native-voice.sock";
export function speechRequest(path: "/offer" | "/health", params: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, method: "POST", path,
      headers: { "Content-Type": "application/json" }, timeout: path === "/offer" ? 20000 : 2000,
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { body += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          if (res.statusCode !== 200) throw new Error("Local speech worker unavailable");
          resolve(JSON.parse(body));
        } catch (err) { reject(err); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("Media negotiation timed out")));
    req.on("error", reject);
    req.end(JSON.stringify(params));
  });
}

/** The kernel closes this connection even if Paperclip kills the plugin worker.
 * The media service then terminates this generation's peers, without any board API. */
export class SpeechLease {
  private req?: ClientRequest;
  private opening?: Promise<string>;

  open(): Promise<string> {
    if (this.opening) return this.opening;
    const id = randomUUID();
    this.opening = new Promise<string>((resolve, reject) => {
      const req = request({ socketPath, path: `/lifetime/${id}`, method: "POST", agent: false }, res => {
        if (res.statusCode !== 200) { req.destroy(new Error("Local speech unavailable")); return; }
        res.once("data", () => { req.setTimeout(0); resolve(id); });
        res.on("error", reject);
        res.resume();
      });
      this.req = req;
      req.setTimeout(4000, () => req.destroy(new Error("Local speech unavailable")));
      req.on("error", reject);
      req.on("close", () => {
        if (this.req === req) { this.req = undefined; this.opening = undefined; }
        reject(new Error("Local speech disconnected"));
      });
      req.end();
    });
    return this.opening;
  }
  close() {
    this.req?.destroy();
    this.req = undefined;
    this.opening = undefined;
  }
}
