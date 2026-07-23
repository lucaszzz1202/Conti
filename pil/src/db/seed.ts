import { loadConfig } from "../config.js";
import { createPool } from "./pool.js";
import { PostgresPilRepository } from "../repositories/postgres-pil-repository.js";

const pool = createPool(loadConfig().DATABASE_URL);
const repository = new PostgresPilRepository(pool);
const actor = { type: "system" as const, id: "development-seed" };

try {
  const user = await repository.createUser(
    { timezone: "Asia/Shanghai", locale: "zh-CN" },
    actor,
  );
  await repository.createContextItem(
    user.id,
    {
      contextType: "goal",
      key: "primary_goal",
      value: { name: "验证 PIL Context API", status: "active" },
      summary: "开发环境示例：验证 PIL Context API",
      sourceType: "system",
      sourceRef: "development-seed",
      confidence: 1,
      approvalStatus: "approved",
      effectiveFrom: new Date(),
      effectiveTo: null,
    },
    actor,
  );
  console.log(JSON.stringify({ seededUserId: user.id }, null, 2));
} finally {
  await pool.end();
}
