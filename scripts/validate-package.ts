import {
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

function expectFailure(command: string[], cwd: string): string {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode === 0) {
    throw new Error(`Command unexpectedly succeeded: ${command.join(" ")}`);
  }

  return `${result.stdout.toString()}\n${result.stderr.toString()}`;
}

function collectFiles(root: string, prefix = ""): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory()
      ? collectFiles(join(root, entry.name), relativePath)
      : [relativePath];
  });
}

function listTarball(tarballPath: string): string[] {
  const result = Bun.spawnSync(["tar", "-tzf", tarballPath], {
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode !== 0) {
    throw new Error(
      `Could not list tarball ${tarballPath}: ${result.stderr.toString()}`,
    );
  }

  return result.stdout
    .toString()
    .split("\n")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .sort();
}

const expectedExports = [
  "BaseServerModule",
  "BaseServerService",
  "Body",
  "BunAdapter",
  "BunKitServer",
  "BunKitStandardServer",
  "BunWebSocketAdapter",
  "Controller",
  "ControllersModule",
  "CorsModule",
  "Delete",
  "FileUploadModule",
  "Get",
  "Headers",
  "HealthModule",
  "MetadataKeys",
  "Methods",
  "Next",
  "Param",
  "ParameterType",
  "Patch",
  "Post",
  "Put",
  "Query",
  "RateLimitModule",
  "Req",
  "RequestContext",
  "RequestContextModule",
  "Res",
  "SecurityModule",
  "ServerRuntime",
  "UploadedFile",
  "Use",
  "createDecoratedTestApp",
  "getFile",
  "getFiles",
];

const consumerPackageJson = (tarballPath: string) =>
  JSON.stringify(
    {
      name: "bun-platform-kit-consumer-validation",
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

const consumerTsconfig = (include: string[]) =>
  JSON.stringify(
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
      include,
    },
    null,
    2,
  );

const consumerSmokeSource = `
import assert from "node:assert/strict";
import * as kit from "bun-platform-kit";
import {
  BaseServerService,
  Body,
  BunKitServer,
  BunWebSocketAdapter,
  Controller,
  ControllersModule,
  Delete,
  FileUploadModule,
  Get,
  Headers,
  Next,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  Use,
  type BunMultipartFile,
  type NextFunction,
  type ServerHandler,
  type ServerInstance,
  type ServerRequest,
  type ServerResponse,
} from "bun-platform-kit";

const expectedExports = ${JSON.stringify(expectedExports)};

for (const name of expectedExports) {
  assert.ok(name in kit, \`Missing public export: \${name}\`);
}

class SmokeService extends BaseServerService {
  name = "smoke";
  started = false;
  stopped = false;

  start(_server: ServerInstance): void {
    this.started = true;
  }

  override async stop(): Promise<void> {
    this.stopped = true;
  }
}

const classMiddleware: ServerHandler = (_req, res, next) => {
  res.set("x-class-middleware", "applied");
  next();
};

const routeMiddleware: ServerHandler = (_req, res, next) => {
  res.set("x-route-middleware", "applied");
  next();
};

interface ItemBody {
  name?: string;
}

@Controller("/api")
@Use(classMiddleware)
class SmokeController {
  @Get("/items/:id")
  getItem(
    @Param("id") id: string,
    @Query("q") q: string | string[] | undefined,
    @Headers("x-test") header: string | undefined,
    @Req() req: ServerRequest,
    @Res() res: ServerResponse,
  ) {
    res.json({ id, q, header, path: req.path });
  }

  @Post("/items")
  @Use(routeMiddleware)
  createItem(@Body() body: ItemBody, @Res() res: ServerResponse) {
    res.status(201).json({ name: body.name ?? null });
  }

  @Put("/items")
  putItem(@Body() body: ItemBody, @Res() res: ServerResponse) {
    res.json({ method: "put", name: body.name ?? null });
  }

  @Patch("/items")
  patchItem(@Body() body: ItemBody, @Res() res: ServerResponse) {
    res.json({ method: "patch", name: body.name ?? null });
  }

  @Delete("/items/:id")
  deleteItem(@Param("id") id: string, @Res() res: ServerResponse) {
    res.json({ deleted: id });
  }

  @Get("/next")
  withNext(@Next() next: NextFunction, @Res() res: ServerResponse) {
    res.json({ nextType: typeof next });
  }

  @Post("/upload")
  upload(
    @UploadedFile("file") file: BunMultipartFile | undefined,
    @Res() res: ServerResponse,
  ) {
    res.json({ fileName: file?.name ?? null });
  }
}

const reservePort = (): number => {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) {
    throw new Error("Could not reserve a test port");
  }
  return port;
};

const service = new SmokeService();
const port = reservePort();
const server = new BunKitServer(port, { hostname: "127.0.0.1" })
  .addModule(new FileUploadModule())
  .addModule(new ControllersModule([SmokeController]))
  .addService(service);

await server.start();

try {
  assert.equal(service.started, true);
  const base = \`http://127.0.0.1:\${port}/api\`;

  const getResponse = await fetch(\`\${base}/items/42?q=hello\`, {
    headers: { "x-test": "abc" },
  });
  assert.equal(getResponse.status, 200);
  assert.equal(getResponse.headers.get("x-class-middleware"), "applied");
  assert.deepEqual(await getResponse.json(), {
    id: "42",
    q: "hello",
    header: "abc",
    path: "/api/items/42",
  });

  const postResponse = await fetch(\`\${base}/items\`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Ada" }),
  });
  assert.equal(postResponse.status, 201);
  assert.equal(postResponse.headers.get("x-class-middleware"), "applied");
  assert.equal(postResponse.headers.get("x-route-middleware"), "applied");
  assert.deepEqual(await postResponse.json(), { name: "Ada" });

  const putResponse = await fetch(\`\${base}/items\`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Grace" }),
  });
  assert.deepEqual(await putResponse.json(), { method: "put", name: "Grace" });

  const patchResponse = await fetch(\`\${base}/items\`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Linus" }),
  });
  assert.deepEqual(await patchResponse.json(), {
    method: "patch",
    name: "Linus",
  });

  const deleteResponse = await fetch(\`\${base}/items/7\`, { method: "DELETE" });
  assert.deepEqual(await deleteResponse.json(), { deleted: "7" });

  const nextResponse = await fetch(\`\${base}/next\`);
  assert.deepEqual(await nextResponse.json(), { nextType: "function" });

  const form = new FormData();
  form.set("file", new File(["content"], "demo.txt", { type: "text/plain" }));
  const uploadResponse = await fetch(\`\${base}/upload\`, {
    method: "POST",
    body: form,
  });
  assert.equal(uploadResponse.status, 200);
  assert.deepEqual(await uploadResponse.json(), { fileName: "demo.txt" });

  const healthResponse = await fetch(\`http://127.0.0.1:\${port}/health\`);
  assert.equal(healthResponse.status, 404);
} finally {
  await new Promise<void>((resolve) => {
    server.getServer()?.close(() => resolve());
  });
}

const wsPort = reservePort();
const wsAdapter = new BunWebSocketAdapter({
  beforeFetch: (request, _bunServer, next) => {
    if (new URL(request.url).pathname === "/ws") {
      return new Response("ws-ok");
    }
    return next();
  },
  websocket: {
    message() {},
  },
});
const wsApp = wsAdapter.createApp();
wsApp.set?.("hostname", "127.0.0.1");
wsAdapter.configure(wsApp, wsPort);
const wsServer = wsAdapter.listen(wsApp, wsPort, () => undefined);

try {
  const wsResponse = await fetch(\`http://127.0.0.1:\${wsPort}/ws\`);
  assert.equal(wsResponse.status, 200);
  assert.equal(await wsResponse.text(), "ws-ok");

  const fallbackResponse = await fetch(
    \`http://127.0.0.1:\${wsPort}/missing\`,
  );
  assert.equal(fallbackResponse.status, 404);
} finally {
  await new Promise<void>((resolve) => {
    wsServer.close(() => resolve());
  });
}

console.log("Package validation smoke test passed");
`;

const workDir = mkdtempSync(join(tmpdir(), "bun-platform-kit-validation-"));
const packDir = join(workDir, "pack");
const consumerDir = join(workDir, "consumer");

try {
  mkdirSync(packDir, { recursive: true });
  mkdirSync(join(consumerDir, "src"), { recursive: true });

  run(["bun", "pm", "pack", "--destination", packDir, "--quiet"], repoRoot);

  const tarball = readdirSync(packDir).find((entry) => entry.endsWith(".tgz"));
  if (!tarball) {
    throw new Error("bun pm pack did not produce a tarball");
  }

  const tarballPath = join(packDir, tarball);
  const expectedTarballEntries = [
    "README.md",
    "package.json",
    ...collectFiles(join(repoRoot, "dist")).map((file) => `dist/${file}`),
  ]
    .map((entry) => `package/${entry}`)
    .sort();
  const actualTarballEntries = listTarball(tarballPath);

  if (
    JSON.stringify(actualTarballEntries) !==
    JSON.stringify(expectedTarballEntries)
  ) {
    throw new Error(
      `Unexpected tarball contents.\nExpected: ${JSON.stringify(expectedTarballEntries)}\nActual: ${JSON.stringify(actualTarballEntries)}`,
    );
  }

  writeFileSync(
    join(consumerDir, "package.json"),
    consumerPackageJson(tarballPath),
  );
  writeFileSync(join(consumerDir, "tsconfig.json"), consumerTsconfig(["src"]));
  writeFileSync(join(consumerDir, "src", "smoke.ts"), consumerSmokeSource);

  run(["bun", "install"], consumerDir);
  run(["bun", "check", "--project", "tsconfig.json"], consumerDir);
  run(["bun", "run", "src/smoke.ts"], consumerDir);
  run(
    [
      "node",
      "-e",
      `const kit = require("bun-platform-kit"); for (const name of ${JSON.stringify(expectedExports)}) { if (!(name in kit)) throw new Error("Missing CommonJS export: " + name); } console.log("CommonJS require validation passed");`,
    ],
    consumerDir,
  );

  writeFileSync(
    join(consumerDir, "deep-import.ts"),
    'import { BunAdapter } from "bun-platform-kit/dist/adapters";\nvoid BunAdapter;\n',
  );
  writeFileSync(
    join(consumerDir, "tsconfig.deep-import.json"),
    consumerTsconfig(["deep-import.ts"]),
  );

  const deepTypeError = expectFailure(
    ["bun", "check", "--project", "tsconfig.deep-import.json"],
    consumerDir,
  );
  if (!deepTypeError.includes("bun-platform-kit/dist/adapters")) {
    throw new Error(
      `Expected deep import type error, received:\n${deepTypeError}`,
    );
  }

  const nodeDeepError = expectFailure(
    ["node", "-e", 'require("bun-platform-kit/dist/adapters")'],
    consumerDir,
  );
  if (!nodeDeepError.includes("ERR_PACKAGE_PATH_NOT_EXPORTED")) {
    throw new Error(
      `Expected Node exports rejection, received:\n${nodeDeepError}`,
    );
  }

  const bunDeepError = expectFailure(
    ["bun", "-e", 'import("bun-platform-kit/dist/adapters")'],
    consumerDir,
  );
  if (!bunDeepError.includes("bun-platform-kit/dist/adapters")) {
    throw new Error(
      `Expected Bun exports rejection, received:\n${bunDeepError}`,
    );
  }

  console.log("Deep import rejection validation passed");
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
