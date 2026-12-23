import { describe, expect, it } from "vitest";
import appJson from "../app.json";
import {
  NOTIFICATION_PERMISSIONS,
  NOTIFICATION_PLUGIN,
  applyReleaseChannel,
} from "./releaseChannel.js";

const base = appJson.expo;

describe("applyReleaseChannel", () => {
  it("leaves app.json untouched for the GitHub build", () => {
    expect(applyReleaseChannel(base, undefined)).toBe(base);
    expect(applyReleaseChannel(base, "")).toBe(base);
    expect(applyReleaseChannel(base, "github")).toBe(base);
  });

  it("drops only the notification plugin and its permissions for Play", () => {
    const play = applyReleaseChannel(base, "play");
    expect(play.plugins).toEqual(base.plugins.filter((p) => p !== NOTIFICATION_PLUGIN));
    expect(play.plugins).toHaveLength(base.plugins.length - 1);
    expect(play.android.permissions).toEqual(
      base.android.permissions.filter((p) => !NOTIFICATION_PERMISSIONS.includes(p)),
    );
    expect(play.android.permissions).toContain("android.permission.CAMERA");
    expect(play.android.blockedPermissions).toEqual([
      ...base.android.blockedPermissions,
      ...NOTIFICATION_PERMISSIONS,
    ]);
    expect(play.android.package).toBe(base.android.package);
    expect(play.android.versionCode).toBe(base.android.versionCode);
  });

  it("does not modify the config it was given", () => {
    const before = JSON.stringify(base);
    applyReleaseChannel(base, "play");
    expect(JSON.stringify(base)).toBe(before);
  });

  it("rejects an unknown channel", () => {
    expect(() => applyReleaseChannel(base, "Play")).toThrow(/CARNET_CHANNEL/);
  });

  it("fails if the notification plugin was renamed in app.json", () => {
    expect(() => applyReleaseChannel({ ...base, plugins: ["expo-font"] }, "play")).toThrow(
      /not in app\.json/,
    );
  });
});
