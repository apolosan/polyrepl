// F-SUBP2-01: TS redactor must cover the same 13 patterns as Python's jev_redact.py
import { describe, expect, it } from "vitest";
import { redact } from "../../../src/rlm/redact.js";

const CASES: Array<{ name: string; input: string; marker: string }> = [
  { name: "api_key", input: "api_key: sk-abcdefghijklmnopqrstuvwxyz1234", marker: "sk-abcdefghijklmnopqrstuvwxyz1234" },
  { name: "bearer", input: "Bearer abcdefghijklmnopqrstuvwxyz1234567890", marker: "abcdefghijklmnopqrstuvwxyz1234567890" },
  { name: "password", input: "password: hunter2secret", marker: "hunter2secret" },
  { name: "private_key", input: "-----BEGIN RSA PRIVATE KEY-----\nMIIBogIBAAJBALRiMLAH\n-----END RSA PRIVATE KEY-----", marker: "MIIBogIBAAJBALRiMLAH" },
  { name: "ssh_path", input: "cat ~/.ssh/id_rsa", marker: "~/.ssh/id_rsa" },
  { name: "aws_key", input: "AKIAIOSFODNN7EXAMPLE", marker: "AKIAIOSFODNN7EXAMPLE" },
  { name: "email", input: "user@example.com", marker: "user@example.com" },
  { name: "phone", input: "+1 (555) 123-4567", marker: "+1 (555) 123-4567" },
  { name: "cpf_br", input: "123.456.789-01", marker: "123.456.789-01" },
  { name: "credit_card", input: "4532015112830366", marker: "4532015112830366" },
  { name: "ipv4", input: "192.168.1.1", marker: "192.168.1.1" },
  { name: "ipv6", input: "2001:0db8:85a3:0000:0000:8a2e:0370:7334", marker: "2001:0db8:85a3" },
  { name: "mac", input: "00:1A:2B:3C:4D:5E", marker: "00:1A:2B:3C:4D:5E" },
];

describe("RF-SUBP2-01: TS redactor parity with Python jev_redact", () => {
  for (const c of CASES) {
    it(`redacts ${c.name}`, () => {
      const out = redact(c.input);
      expect(out).not.toContain(c.marker);
    });
  }
});