import { expect, test } from '@playwright/test';
import { ArticleLinkProps, ArticleProps, AuthenticateFnProps, ScanFnProps } from './types';

// Otago Daily Times is scraped anonymously, so only what an anonymous reader is shown is in scope:
// - a FREE article renders its whole body at once, and that is scraped;
// - a PREMIUM article is served with an EMPTY body container and Piano's subscription offer on top, so there is
//   nothing to scrape and scanArticle must refuse it rather than persist a blank over a News Item.
// Free articles can be very short (a 102 char quiz page, say), so any text at all counts as a pass.
const MIN_PAGE_TEXT_CHAR_COUNT = 0;
// The section listings that get sampled. /news/dunedin is all premium and /news/national all free at the time of
// writing, but neither is guaranteed, so both are read and the articles are told apart by their teaser class.
const SECTIONS = ['/news/dunedin', '/news/national'];
const FREE_ARTICLES_PER_RUN = 3;

// Piano fills the body in one write, but not necessarily by the first read: a locked or metered page
// renders only a lead/teaser paragraph, and a production run persisted 85 chars of standfirst that way.
// So settle on a body length that has stopped changing instead of trusting the first non-empty read.
const ARTICLE_BODY_SELECTOR = 'div.article-body p:not(.paywallbox)';
const BODY_SETTLE_POLL_MS = 250;
const BODY_SETTLE_POLLS = 3;
const BODY_SETTLE_TIMEOUT_MS = 20000;

// The paywall's subscription offer is Piano's modal. Match on that and not on any iframe[id^="offer-"]:
// Piano also runs promotional offers (a Black Friday ribbon in #piano-bottom-ribbon, say) on EVERY page,
// signed in or out. They render as offer- iframes too, but carry no sign in link and say nothing about
// whether the article is paywalled, so a bare offer- match is both ambiguous and wrong.
const PAYWALL_OFFER_SELECTOR = '.tp-modal iframe[id^="offer-"]';

type TeaserLinkProps = ArticleLinkProps & { premium: boolean };

test.describe('page-text-scan group-v2-a', () => {
  // This is the path the page-text-scan-v2 workflow itself takes: it opens a news_item link directly, never the
  // home page, and loops the articles in one browser session.
  test('testing Otago Daily Times at https://www.odt.co.nz scraping free articles without signing in', async ({ page }) => {
    const url = 'https://www.odt.co.nz';
    const articles = await pickArticles({ page, url, premium: false, count: FREE_ARTICLES_PER_RUN });

    await authenticate({ page });

    for (const { link } of articles) {
      const { text } = await scanArticle({ page, url: link });
      console.log(`Scraped ${text.length} chars from ${link.split('/').pop()}`);
      expect(text.length, `No article text in ${link}`).toBeGreaterThan(MIN_PAGE_TEXT_CHAR_COUNT);
    }

    await logout({ page });
  });

  // Premium articles are the paywall working as intended: the body is never delivered to an anonymous reader, so
  // the scrape has to come back with an error and no text at all.
  test('testing Otago Daily Times at https://www.odt.co.nz refusing a premium article behind the paywall', async ({ page }) => {
    const url = 'https://www.odt.co.nz';
    const [article] = await pickArticles({ page, url, premium: true, count: 1 });

    await page.goto(article.link, { waitUntil: 'domcontentloaded' });

    // Opening a premium article directly pops Piano's subscription offer. Assert it really showed, so this
    // test can't silently pass on an article that turned out to be free.
    await page.locator(PAYWALL_OFFER_SELECTOR).waitFor();
    expect(await page.locator(PAYWALL_OFFER_SELECTOR).count()).toBeGreaterThan(0);

    await authenticate({ page });

    await expect(scanArticle({ page, url: article.link })).rejects.toThrow(/Subscription offer still showing/);

    await logout({ page });
  });
});

// Reads every section, then returns `count` distinct random articles of the requested kind
async function pickArticles({
  page,
  url,
  premium,
  count
}: ScanFnProps & { premium: boolean; count: number }): Promise<Array<TeaserLinkProps>> {
  const articles: Array<TeaserLinkProps> = [];
  for (const section of SECTIONS) {
    articles.push(...(await getLinks({ page, url: `${url}${section}` })));
  }
  expect(articles.length).toBeGreaterThan(0);

  const matching = [...new Map(articles.filter((a) => a.premium === premium).map((a) => [a.link, a])).values()];
  console.log(
    `Found ${articles.length} articles across ${SECTIONS.join(', ')}, ${matching.length} of them ${premium ? 'premium' : 'free'}.`
  );
  expect(matching.length, `No ${premium ? 'premium' : 'free'} article to test with`).toBeGreaterThan(0);

  // Pick random articles from the list returned
  const picked = [...matching].sort(() => Math.random() - 0.5).slice(0, count);
  picked.forEach((a) => console.log(`Picked ${premium ? 'premium' : 'free'} article: ${a.link}`));

  return picked;
}

// Otago Daily Times is scraped anonymously, so there is deliberately no login flow
async function authenticate({}: AuthenticateFnProps) {}

async function getLinks({ page, url }: ScanFnProps): Promise<Array<TeaserLinkProps>> {
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // Wait for the section listing to load
  await page.locator('div.default-section-list div.teaser').first().waitFor();

  // Find all article teasers in the section listing
  const teasers = [...(await page.locator('div.default-section-list div.teaser').all())];

  // Extract & return all links, titles & descriptions for each article. Note ODT hrefs are absolute,
  // and not every teaser carries a description.
  const articles = await Promise.all(
    teasers.map(async (teaser) => {
      const title = teaser.locator('h3.teaser-title > a').first();
      const description = teaser.locator('div.teaser-text > a').first();

      if ((await title.count()) === 0) return null;

      return {
        link: (await title.getAttribute('href')) as string,
        title: await title.innerText(),
        description: (await description.count()) > 0 ? await description.innerText() : '',
        premium: ((await teaser.getAttribute('class')) ?? '').includes('teaser-premium')
      };
    })
  );

  return articles.filter((a) => a && a.link) as Array<TeaserLinkProps>;
}

async function scanArticle({ page, url }: ScanFnProps): Promise<ArticleProps> {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Free articles render the body as div#article-body, paywalled ones as div#article_body_paywall.
  // Both carry the article-body class, so match on that rather than on either id.
  //
  // The container alone proves nothing: on a paywalled article it is served EMPTY and Piano only fills it for
  // an entitled session. Reading on the first non-empty poll is what truncated articles to their standfirst,
  // so read it only once the length has settled.
  const text = await readSettledArticleText(page);

  // A subscription offer still on screen means this is a paywalled article, so whatever rendered is a
  // teaser — refuse it rather than persist a truncated body over a News Item.
  if ((await page.locator(PAYWALL_OFFER_SELECTOR).count()) > 0) {
    throw new Error(`Subscription offer still showing — article is paywalled: ${url}`);
  }

  if (text.length === 0) {
    throw new Error(`Article body never filled — paywall-locked: ${url}`);
  }

  return { text };
}

// Article Text. :not(.paywallbox) drops the paywall prompt Piano can inject into the body. Polls until
// the joined length holds steady, so a body still being written isn't mistaken for a complete one.
async function readSettledArticleText(page: Record<string, any>): Promise<string> {
  const deadline = Date.now() + BODY_SETTLE_TIMEOUT_MS;
  let text = '';
  let previousLength = -1;
  let unchangedPolls = 0;

  while (Date.now() < deadline) {
    text = (await page.locator(ARTICLE_BODY_SELECTOR).allTextContents()).join('');

    if (text.length > 0 && text.length === previousLength) {
      if (++unchangedPolls >= BODY_SETTLE_POLLS) return text;
    } else {
      unchangedPolls = 0;
    }

    previousLength = text.length;
    await page.waitForTimeout(BODY_SETTLE_POLL_MS);
  }

  return text;
}

async function logout({}: AuthenticateFnProps) {}
