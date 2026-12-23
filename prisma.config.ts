import { defineConfig as orm, prisma7Schema, postgres17, postgresDriver } from "@prisma/orm-postgres/config";
import { definePrismaConfig } from "prisma/config";
import { defineConfig as composer } from "@prisma/composer/config";
import { nextjsBuild } from "@prisma/composer/nextjs/control";
import { nodeBuild } from "@prisma/composer/node/control";
import { prismaCloud, prismaState } from "@prisma/composer-prisma-cloud/control";

// Prisma ORM 8 configuration. `prisma7Schema` reads the repository's existing
// prisma/schema.prisma (written for Prisma ORM 6) as the contract; the
// capabilities list is required for `prisma contract emit` since 8.0.0-rc.30.
// `output` is where contract.json / contract.d.ts land, so the Prisma 8
// client and the Compute service declaration both find them.
export default definePrismaConfig({
  orm: orm({
    contract: prisma7Schema("prisma/schema.prisma", {
      requiredCapabilities: [...postgres17, ...postgresDriver],
    }),
    output: "src/prisma",
    db: { connection: process.env["DATABASE_URL"]! },
  }),
  deploy: composer({
    entry: "./module.mjs",
    extensions: [prismaCloud(), nodeBuild(), nextjsBuild()],
    state: prismaState(),
  }),
});
