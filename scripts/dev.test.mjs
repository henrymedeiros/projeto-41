import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { isPortInUse } from "./dev.mjs";

describe("isPortInUse", () => {
  it("detects an instance already listening, and a free port after it closes", async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    expect(await isPortInUse(port)).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    expect(await isPortInUse(port)).toBe(false);
  });
});
