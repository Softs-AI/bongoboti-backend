import { test } from "node:test";
import assert from "node:assert/strict";
import { isLocalMongo } from "../scripts/resetAttributes";

test("only a localhost database may be reset", () => {
  assert.equal(isLocalMongo("mongodb://127.0.0.1:27018/bongoboti"), true);
  assert.equal(isLocalMongo("mongodb://user:pw@localhost:27017/x?authSource=admin"), true);
  assert.equal(isLocalMongo("mongodb+srv://u:p@cluster.example.net/bongoboti"), false);
  assert.equal(isLocalMongo("mongodb://localhost.evil.com/x"), false);
  assert.equal(isLocalMongo("mongodb://127.0.0.1,db.example.com/x"), false);
  assert.equal(isLocalMongo(""), false);
});
