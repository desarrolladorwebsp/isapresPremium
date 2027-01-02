// Simulate browser cookie assignments without dropping other keys.
export class JourneyTestCookies {
  private values = new Map<string, string>();
  get cookie() {
    return Array.from(this.values, ([key, value]) => key + "=" + value).join("; ");
  }
  set cookie(raw: string) {
    const [key, value] = raw.split(";")[0].split("=");
    if (!value || raw.includes("Max-Age=0")) this.values.delete(key);
    else this.values.set(key, value);
  }
}
