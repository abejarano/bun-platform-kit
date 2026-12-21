import {
  BaseServerService,
  Body,
  BunKitServer,
  Controller,
  ControllersModule,
  Get,
  Next,
  Param,
  Post,
  Query,
  Req,
  Res,
  Use,
  type NextFunction,
  type ServerHandler,
  type ServerInstance,
  type ServerRequest,
  type ServerResponse,
} from "bun-platform-kit";

const middleware: ServerHandler = (_req, res, next) => {
  res.set("x-aot-middleware", "ok");
  next();
};

interface EchoBody {
  message?: string;
}

@Controller("/aot")
@Use(middleware)
class AotController {
  @Get("/hello/:name")
  hello(
    @Param("name") name: string,
    @Query("greeting") greeting: string | string[] | undefined,
    @Req() req: ServerRequest,
    @Res() res: ServerResponse,
  ) {
    res.json({ hello: name, greeting, path: req.path });
  }

  @Post("/echo")
  echo(
    @Body() body: EchoBody,
    @Query("tag") tag: string | string[] | undefined,
    @Res() res: ServerResponse,
  ) {
    res.status(201).json({ message: body.message ?? null, tag });
  }

  @Get("/next")
  withNext(@Res() res: ServerResponse, @Next() next: NextFunction) {
    res.json({ nextType: typeof next });
  }
}

class CounterService extends BaseServerService {
  name = "counter";
  started = false;

  start(_server: ServerInstance): void {
    this.started = true;
    console.log("counter service started");
  }

  override async stop(): Promise<void> {
    console.log("counter service stopped");
  }
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 43111);
  const service = new CounterService();
  const server = new BunKitServer(port, { hostname: "127.0.0.1" })
    .addModule(new ControllersModule([AotController]))
    .addService(service);

  await server.start();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
