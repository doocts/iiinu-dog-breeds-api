import { prisma } from "./client";

// The database is being rebuilt: its tables come back with the seed that fills them from data/.
async function main() {
  console.log("Nothing to seed yet.");
}

main()
  .catch((e) => {
    console.error("[FAIL]", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
