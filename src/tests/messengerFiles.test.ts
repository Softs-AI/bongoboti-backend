import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAlert } from "../messenger/alerts";
import { isMetaFile, mimeTypeOf } from "../messenger/files";
import { isEmail } from "../Utils/sendMail";

test("a file's kind is told from its bytes", () => {
  const kind = (text: string) => mimeTypeOf(Buffer.from(text, "latin1"));
  assert.equal(kind("\xff\xd8\xff\xe0"), "image/jpeg");
  assert.equal(kind("\x89PNG\r\n"), "image/png");
  assert.equal(kind("RIFF0000WAVEfmt "), "audio/wav");
  assert.equal(kind("\0\0\0\x20ftypM4A "), "audio/mp4");
  assert.equal(kind("\xff\xf1\x50"), "audio/aac");
  assert.equal(kind("\xff\xfb\x90"), "audio/mp3");
  assert.equal(kind("<svg onload=x>"), "");
  assert.equal(kind(""), "");
});

test("only files on Meta's own servers are opened", () => {
  assert.ok(isMetaFile("https://scontent.xx.fbcdn.net/a.jpg"));
  assert.ok(isMetaFile("https://cdn.fbsbx.com/v/a.mp4"));
  for (const bad of ["http://cdn.fbsbx.com/a", "https://fbcdn.net.evil.test/a", "https://evilfbcdn.net/a", "https://127.0.0.1/", "x"])
    assert.equal(isMetaFile(bad), false);
});

test("an alert links to the chat and cannot carry HTML from a customer", () => {
  const mail = buildAlert("A customer needs a person", "<img src=x>: refund", "/messenger?conversation=1");
  assert.match(mail.text, /https:\/\/admin\.bongoboti\.com\/messenger\?conversation=1/);
  assert.ok(!mail.html.includes("<img"));
});

test("one plain address is an email address", () => {
  assert.ok(isEmail("a.b@shop.test"));
  for (const bad of ["a@b", "a@b.test, c@d.test", "A <a@b.test>", ""]) assert.equal(isEmail(bad), false);
});
