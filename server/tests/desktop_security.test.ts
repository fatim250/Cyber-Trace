import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildDesktopCspHeader,
  isAllowedIpcSenderUrl,
  isAllowedOAuthPopupUrl,
  isLoopbackOrigin,
  isSafeExternalHttpUrl,
  redactUrlQuery,
  sanitizeExternalUrl,
} from "../../desktop/security.ts";
import { clampWindowBounds } from "../../desktop/windowState.ts";

describe("Desktop Security Policies & Window Bounds", () => {
  it("validates loopback origins strictly on localhost and 127.0.0.1", () => {
    assert.equal(isLoopbackOrigin("http://localhost:41234/cases", 41234), true);
    assert.equal(isLoopbackOrigin("http://127.0.0.1:41234/", 41234), true);
    assert.equal(isLoopbackOrigin("http://localhost:41235/", 41234), false);
    assert.equal(isLoopbackOrigin("https://localhost:41234/", 41234), false);
    assert.equal(isLoopbackOrigin("http://evil.example:41234/", 41234), false);
    assert.equal(isLoopbackOrigin("file:///etc/passwd"), false);
  });

  it("permits only Firebase authDomain, Google OAuth, and about:blank in popups", () => {
    const authDomain = "substantial-joy-cv0ns.firebaseapp.com";
    assert.equal(isAllowedOAuthPopupUrl("about:blank", authDomain), true);
    assert.equal(
      isAllowedOAuthPopupUrl("https://substantial-joy-cv0ns.firebaseapp.com/__/auth/handler", authDomain),
      true,
    );
    assert.equal(
      isAllowedOAuthPopupUrl("https://accounts.google.com/o/oauth2/auth?client_id=123", authDomain),
      true,
    );
    assert.equal(
      isAllowedOAuthPopupUrl("http://accounts.google.com/o/oauth2/auth", authDomain),
      false,
    );
    assert.equal(
      isAllowedOAuthPopupUrl("https://attacker.example/phish", authDomain),
      false,
    );
    assert.equal(isAllowedOAuthPopupUrl("javascript:alert(1)", authDomain), false);
  });

  it("blocks non-HTTPS external URLs and dangerous schemes", () => {
    assert.equal(isSafeExternalHttpUrl("https://owasp.org/www-project-top-ten/"), true);
    assert.equal(sanitizeExternalUrl("https://cybertrace.example/docs"), "https://cybertrace.example/docs");
    assert.equal(isSafeExternalHttpUrl("http://example.com"), false);
    assert.equal(isSafeExternalHttpUrl("file:///etc/passwd"), false);
    assert.equal(isSafeExternalHttpUrl("javascript:alert(1)"), false);
    assert.equal(sanitizeExternalUrl("data:text/html,<script>alert(1)</script>"), null);
  });

  it("verifies trusted IPC sender URLs against active loopback port and loading page", () => {
    const loadingUrl = "file:///app/desktop/loading.html";
    assert.equal(isAllowedIpcSenderUrl("http://localhost:5001/cases", 5001, loadingUrl), true);
    assert.equal(isAllowedIpcSenderUrl("file:///app/desktop/loading.html", 5001, loadingUrl), true);
    assert.equal(isAllowedIpcSenderUrl("file:///tmp/evil.html", 5001, loadingUrl), false);
    assert.equal(isAllowedIpcSenderUrl("http://localhost:9999/", 5001, loadingUrl), false);
    assert.equal(isAllowedIpcSenderUrl("https://evil.example/", 5001, loadingUrl), false);
  });

  it("constructs strict desktop CSP allowing loopback, Google Fonts, and Firebase Auth", () => {
    const csp = buildDesktopCspHeader(
      "http://localhost:45123",
      "substantial-joy-cv0ns.firebaseapp.com",
    );
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes("http://localhost:45123"));
    assert.ok(csp.includes("https://substantial-joy-cv0ns.firebaseapp.com"));
    assert.ok(csp.includes("https://accounts.google.com"));
  });

  it("redacts sensitive query parameters when logging URLs", () => {
    assert.equal(
      redactUrlQuery("https://accounts.google.com/o/oauth2/auth?code=secret&state=xyz"),
      "https://accounts.google.com/o/oauth2/auth",
    );
    assert.equal(redactUrlQuery("not a url"), "[invalid-url]");
  });

  it("clamps window bounds to minimum dimensions and resets off-screen coordinates", () => {
    const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    const defaults = { width: 1380, height: 880, isMaximized: false };

    const tooSmall = clampWindowBounds({ x: 50, y: 50, width: 400, height: 300 }, defaults, displays);
    assert.equal(tooSmall.width, 1024);
    assert.equal(tooSmall.height, 680);
    assert.equal(tooSmall.x, 50);

    const offscreen = clampWindowBounds({ x: 5000, y: 5000, width: 1200, height: 800 }, defaults, displays);
    assert.equal(offscreen.x, undefined);
    assert.equal(offscreen.y, undefined);
    assert.equal(offscreen.width, 1200);
    assert.equal(offscreen.height, 800);
  });
});
