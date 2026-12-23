// @ts-check
import { appRoot } from "@prisma/composer";
import { postgres, dataContract } from "@prisma/composer-prisma-cloud/orm";
import ucxpMessengerContractJson from "./src/prisma/contract.json" with { type: "json" };
import ucxpMessengerService from "./service.mjs";
import ucxpRemoteVaultRelayService from "./mini-services/remote-vault-relay/service.mjs";

export default appRoot("2026-12-23T07:54:40.005Z", ({ provision }) => {
  const database = provision(postgres({ name: "database", contract: dataContract(ucxpMessengerContractJson), config: "./prisma.config.ts", targetRef: "@contract" }));
  provision(ucxpMessengerService, { id: "ucxpmessenger", deps: { db: database } });
  provision(ucxpRemoteVaultRelayService, { id: "ucxpremotevaultrelay" });
});
