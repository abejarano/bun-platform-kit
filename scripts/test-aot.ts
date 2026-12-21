import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(process.cwd());

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });

  if (result.exitCode !== 0) {
    throw new Error(
      `Command failed with exit code ${result.exitCode}: ${command.join(" ")}`,
    );
  }
}

function reservePort(): number {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) {
    throw new Error("Could not reserve a port for the AOT smoke test");
  }
  return port;
}

async function waitForResponse(
  url: string,
  timeoutMs = 15_000,
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      return await fetch(url);
    } catch (error) {
      lastError = error;
      await Bun.sleep(100);
    }
  }

  throw new Error(`Timed out waiting for ${url}: ${String(lastError)}`);
}

async function readStream(
  stream: number | ReadableStream<Uint8Array> | undefined,
): Promise<string> {
  if (!stream || typeof stream === "number") {
    return "";
  }
  return new Response(stream).text();
}

const consumerPackageJson = (tarballPath: string) =>
  JSON.stringify(
    {
      name: "bun-platform-kit-aot-validation",
      private: true,
      type: "module",
      dependencies: {
        "bun-platform-kit": `file:${tarballPath}`,
      },
      devDependencies: {
        "@types/bun": "^1.5.0",
      },
    },
    null,
    2,
  );

const consumerTsconfig = JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      module: "Preserve",
      moduleResolution: "bundler",
      strict: true,
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
      esModuleInterop: true,
      skipLibCheck: true,
      noEmit: true,
      types: ["bun"],
    },
    include: ["server.ts"],
  },
  null,
  2,
);

async function main(): Promise<void> {
  const workDir = mkdtempSync(join(tmpdir(), "bun-platform-kit-aot-"));
  const packDir = join(workDir, "pack");
  const consumerDir = join(workDir, "consumer");
  let child: ReturnType<typeof Bun.spawn> | undefined;

  try {
    mkdirSync(packDir, { recursive: true });
    mkdirSync(consumerDir, { recursive: true });

    run(["bun", "pm", "pack", "--destination", packDir, "--quiet"], repoRoot);

    const tarball = readdirSync(packDir).find((entry) =>
      entry.endsWith(".tgz"),
    );
    if (!tarball) {
      throw new Error("bun pm pack did not produce a tarball");
    }

    const tarballPath = join(packDir, tarball);
    writeFileSync(
      join(consumerDir, "package.json"),
      consumerPackageJson(tarballPath),
    );
    writeFileSync(join(consumerDir, "tsconfig.json"), consumerTsconfig);
    copyFileSync(
      join(repoRoot, "tests", "fixtures", "aot", "server.ts"),
      join(consumerDir, "server.ts"),
    );

    run(["bun", "install"], consumerDir);
    run(["bun", "check", "--aot", "./server.ts"], consumerDir);
    run(["bun", "compile", "./server.ts", "--outfile", "server"], consumerDir);

    const executable = join(consumerDir, "server");
    if (!existsSync(executable)) {
      throw new Error(`AOT compilation did not produce ${executable}`);
    }

    const port = reservePort();
    const running = Bun.spawn([executable], {
      cwd: consumerDir,
      env: { ...process.env, PORT: String(port) },
      stdout: "pipe",
      stderr: "pipe",
    });
    child = running;

    const base = `http://127.0.0.1:${port}`;
    const helloResponse = await waitForResponse(
      `${base}/aot/hello/world?greeting=hi`,
    );
    assert.equal(helloResponse.status, 200);
    assert.equal(helloResponse.headers.get("x-aot-middleware"), "ok");
    assert.deepEqual(await helloResponse.json(), {
      hello: "world",
      greeting: "hi",
      path: "/aot/hello/world",
    });

    const echoResponse = await fetch(`${base}/aot/echo?tag=v1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "compiled" }),
    });
    assert.equal(echoResponse.status, 201);
    assert.equal(echoResponse.headers.get("x-aot-middleware"), "ok");
    assert.deepEqual(await echoResponse.json(), {
      message: "compiled",
      tag: "v1",
    });

    const nextResponse = await fetch(`${base}/aot/next`);
    assert.equal(nextResponse.status, 200);
    assert.deepEqual(await nextResponse.json(), { nextType: "function" });

    const missingResponse = await fetch(`${base}/missing`);
    assert.equal(missingResponse.status, 404);

    running.kill("SIGTERM");
    const exited = await Promise.race([
      running.exited.then(() => true),
      Bun.sleep(5_000).then(() => false),
    ]);
    if (!exited) {
      running.kill(9);
      await running.exited;
      throw new Error("Compiled AOT server did not exit after SIGTERM");
    }

    const stdout = await readStream(running.stdout);
    const stderr = await readStream(running.stderr);
    assert.match(stdout, /counter service started/);
    assert.doesNotMatch(stderr, /Error/);
    child = undefined;

    console.log("AOT validation passed");
  } finally {
    if (child && child.exitCode === null) {
      child.kill(9);
      await child.exited;
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
