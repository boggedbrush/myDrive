import getEnvVariables from "../enviroment/get-env-variables";
import installProcessHandlers from "./process-handlers";
installProcessHandlers();
getEnvVariables();
import getKey from "../key/get-key";
import servers from "./server";
import prepareDatabase from "../db/postgres/startup";
import { closePool } from "../db/postgres/pool";
import installShutdownHandlers, { shutdownTimeoutMs } from "./shutdown";

const { server, serverHttps } = servers;

const serverStart = async () => {
  let timeoutMs: number;
  try {
    timeoutMs = shutdownTimeoutMs();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  installShutdownHandlers({
    servers: [server, serverHttps],
    closePool,
    timeoutMs,
  });

  await getKey();

  // Requests are accepted only once the database is reachable and its
  // schema is up to date.
  try {
    await prepareDatabase();
  } catch (error) {
    console.error(
      "Could not prepare the database:",
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  }

  console.log("ENV", process.env.NODE_ENV);

  const httpPort = process.env.HTTP_PORT || process.env.PORT || 3000;
  const httpsPort = process.env.HTTPS_PORT || 8080

  if (process.env.NODE_ENV === "production" && process.env.SSL === "true") {
    server.listen(httpPort, process.env.URL, () => {
      console.log("Http Server Running On Port:", httpPort);
    });

    serverHttps.listen(httpsPort, function () {
      console.log("Https Server Running On Port:", httpsPort);
    });
  } else if (process.env.NODE_ENV === "production") {
    server.listen(httpPort, process.env.URL, () => {
      console.log("Http Server (No-SSL) Running On Port:", httpPort);
    });
  } else {
    server.listen(httpPort, process.env.URL, () => {
      console.log("\nDevelopment Backend Server Running On :", httpPort);
    });
  }
};

serverStart();
