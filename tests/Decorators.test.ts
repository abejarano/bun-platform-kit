import { describe, expect, it } from "bun:test";
import {
  Body,
  Controller,
  Delete,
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
} from "../src/decorators";
import { BunKitServer } from "../src/BunKitServer";
import { ControllersModule, FileUploadModule } from "../src/modules";
import type {
  BunMultipartFile,
  NextFunction,
  ServerHandler,
  ServerRequest,
  ServerResponse,
} from "../src/abstract";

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

@Controller("/decorators")
@Use(classMiddleware)
class DecoratorsController {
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

describe("legacy decorators", () => {
  it("preserves middleware, routes, and parameter metadata", async () => {
    const port = reservePort();
    const server = new BunKitServer(port, { hostname: "127.0.0.1" })
      .addModule(new FileUploadModule())
      .addModule(new ControllersModule([DecoratorsController]));
    await server.start();

    try {
      const base = `http://127.0.0.1:${port}/decorators`;

      const getResponse = await fetch(`${base}/items/42?q=hello`, {
        headers: { "x-test": "abc" },
      });
      expect(getResponse.status).toBe(200);
      expect(getResponse.headers.get("x-class-middleware")).toBe("applied");
      expect(await getResponse.json()).toEqual({
        id: "42",
        q: "hello",
        header: "abc",
        path: "/decorators/items/42",
      });

      const postResponse = await fetch(`${base}/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ada" }),
      });
      expect(postResponse.status).toBe(201);
      expect(postResponse.headers.get("x-class-middleware")).toBe("applied");
      expect(postResponse.headers.get("x-route-middleware")).toBe("applied");
      expect(await postResponse.json()).toEqual({ name: "Ada" });

      const putResponse = await fetch(`${base}/items`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Grace" }),
      });
      expect(await putResponse.json()).toEqual({
        method: "put",
        name: "Grace",
      });

      const patchResponse = await fetch(`${base}/items`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Linus" }),
      });
      expect(await patchResponse.json()).toEqual({
        method: "patch",
        name: "Linus",
      });

      const deleteResponse = await fetch(`${base}/items/7`, {
        method: "DELETE",
      });
      expect(await deleteResponse.json()).toEqual({ deleted: "7" });

      const nextResponse = await fetch(`${base}/next`);
      expect(await nextResponse.json()).toEqual({ nextType: "function" });

      const form = new FormData();
      form.set(
        "file",
        new File(["content"], "demo.txt", { type: "text/plain" }),
      );
      const uploadResponse = await fetch(`${base}/upload`, {
        method: "POST",
        body: form,
      });
      expect(uploadResponse.status).toBe(200);
      expect(await uploadResponse.json()).toEqual({ fileName: "demo.txt" });
    } finally {
      await new Promise<void>((resolve) => {
        server.getServer()?.close(() => resolve());
      });
    }
  });
});
