// @ts-check
import nextjs from "@prisma/composer/nextjs";
import { compute } from "@prisma/composer-prisma-cloud";
import { postgres, dataContract } from "@prisma/composer-prisma-cloud/orm";
import ucxpMessengerContractJson from "./src/prisma/contract.json" with { type: "json" };

export default compute({
  name: "ucxp-messenger",
  deps: { db: postgres(dataContract(ucxpMessengerContractJson)) },
  build: nextjs({ module: import.meta.url, appDir: "." }),
});
