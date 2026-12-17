// AWS WAF token. Ported from cv3inx/turnstile-solver (MIT): navigate to the
// target and poll the browser's cookie jar for the aws-waf-token cookie that
// the challenge JS sets once it clears.
interface AwsWafData {
    domain: string;
    proxy?: { username?: string; password?: string };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function awswaf({ domain, proxy }: AwsWafData, page: any): Promise<{ token: string; cookie: string; user_agent: string; url: string }> {
    if (!domain) throw new Error("Missing domain/url parameter");
    const timeout = (global as any).timeOut || 60000;
    const deadline = Date.now() + timeout;

    if (proxy?.username && proxy?.password) {
        await page.authenticate({ username: proxy.username, password: proxy.password });
    }

    await page.goto(domain, { waitUntil: "domcontentloaded", timeout });

    // Scoped to the page's own URL (puppeteer's page.cookies() does this),
    // never the whole browser's jar: the page pool is shared across
    // requests/domains, and an unscoped cookie read would return a stale
    // token left behind by an earlier request on a different site.
    let found: any = null;
    while (Date.now() < deadline) {
        const cookies = await page.cookies();
        found = cookies.find((c: any) => c.name === "aws-waf-token");
        if (found) break;
        await sleep(1000);
    }

    if (!found) throw new Error(`aws-waf-token not set within ${Math.round(timeout / 1000)}s`);

    const user_agent = await page.evaluate("navigator.userAgent").catch(() => "");
    return {
        token: found.value,
        cookie: `aws-waf-token=${found.value}`,
        user_agent,
        url: page.url(),
    };
}

export default awswaf;
