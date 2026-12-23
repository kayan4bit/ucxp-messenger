// @ts-check
import node from "@prisma/composer/node";
import { compute } from "@prisma/composer-prisma-cloud";

export default compute({
  name: "ucxp-remote-vault-relay",
  deps: {},
  build: node({ module: import.meta.url, entry: "index.ts", dependencies: "external" }),
});
