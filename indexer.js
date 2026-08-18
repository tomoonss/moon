
require("dotenv").config();
const express = require("express");
const { ethers } = require("ethers");
const { createClient } = require("@supabase/supabase-js");
const WebSocket = require("ws");

const {
  RPC_URL,
  CONTRACT_ADDRESS,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  PORT
} = process.env;

const HTTP_PORT = PORT || 3000;

// ---------- 链上连接 ----------
const PRICE_POINT_ABI = [
  "event PricePoint(uint256 price, uint256 bookValue, uint256 circSupply, uint256 timestamp)"
];
const provider = new ethers.providers.JsonRpcProvider(RPC_URL);
const contract = new ethers.Contract(CONTRACT_ADDRESS, PRICE_POINT_ABI, provider);

// ---------- Supabase ----------
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  realtime: { transport: WebSocket }
});

/** 把事件写入 price_points 表（只保留核心字段） */
async function insertPricePoints(events) {
  if (!events || events.length === 0) return 0;

  const rows = events.map((ev) => ({
    block_number: ev.blockNumber,
    log_index: ev.logIndex,
    price: ev.args.price.toString(),
    event_timestamp: new Date(ev.args.timestamp.toNumber() * 1000).toISOString()
    // created_at 由数据库自动生成，不需要在这里处理
  }));

  const { error } = await supabase
    .from("price_points")
    .upsert(rows, { onConflict: "block_number,log_index" });

  if (error) {
    console.error("[price_points] 插入失败：", error.message);
  } else {
    console.log(`[price_points] 成功写入 ${rows.length} 条记录`);
  }
  return rows.length;
}

/** 实时监听（保留核心） */
function startLiveListening() {
  contract.on(contract.filters.PricePoint(), async (price, bookValue, circSupply, timestamp, event) => {
    console.log(`[live] 捕获新事件 区块 ${event.blockNumber} 价格 ${ethers.utils.formatUnits(price, 18)}`);
    await insertPricePoints([event]);
  });

  console.log("[live] 实时监听已启动...");
}

// ---------- HTTP 服务（健康检查） ----------
const app = express();
app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "buyback-price-indexer (live only)" });
});

app.listen(HTTP_PORT, () => {
  console.log(`服务运行在端口 ${HTTP_PORT}`);
});

// ---------- 启动 ----------
function main() {
  startLiveListening();   // 只保留实时监听
}

main();

process.on("SIGTERM", () => process.exit(0));