import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WinstonLoggerService } from 'src/logger';
import { ArticleLinkProps, ArticleProps, AuthenticateFnProps, ScanFnProps, ScannerProps } from '../../types';

// Piano fills the body in one write, but not necessarily by the first read: a locked or metered page
// renders only a lead/teaser paragraph. Reading on the first non-empty poll truncated articles to their
// standfirst, so the body is read only once its length has settled.
const ARTICLE_BODY_SELECTOR = 'div.article-body p:not(.paywallbox)';
const BODY_SETTLE_POLL_MS = 250;
const BODY_SETTLE_POLLS = 3;
const BODY_SETTLE_TIMEOUT_MS = 20000;

// The paywall's subscription offer is Piano's modal. Match on that and not on any iframe[id^="offer-"]:
// Piano also runs promotional offers (a Black Friday ribbon in #piano-bottom-ribbon, say) on EVERY page,
// signed in or out. They render as offer- iframes too, but say nothing about whether the article is
// paywalled, so a bare offer- match is both ambiguous and wrong.
const PAYWALL_OFFER_SELECTOR = '.tp-modal iframe[id^="offer-"]';

@Injectable()
export class OtagoDailyTimesService implements ScannerProps {
  constructor(
    protected configService: ConfigService,
    protected logger: WinstonLoggerService
  ) {
    this.logger.setContext(OtagoDailyTimesService.name);
  }

  // Otago Daily Times is scraped anonymously, so there is deliberately no login flow
  async authenticate({}: AuthenticateFnProps) {}

  async scanHome({}: ScanFnProps): Promise<Array<ArticleLinkProps>> {
    return [];
  }

  async scanArticle({ page, url }: ScanFnProps): Promise<ArticleProps> {
    await page.goto(url, { waitUntil: 'domcontentloaded' });

    // Free articles render the body as div#article-body, paywalled ones as div#article_body_paywall.
    // Both carry the article-body class, so match on that rather than on either id.
    //
    // A free article renders its whole body at once. A premium one is served with the container EMPTY, because
    // Piano only fills it for an entitled session, so neither the element's presence nor a first non-empty
    // read proves the body is complete.
    const text = await this.readSettledArticleText({ page });

    // A subscription offer on screen means this is a premium article and, with no login, whatever rendered is
    // a teaser at best — refuse it rather than persist a truncated body over a News Item.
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
  private async readSettledArticleText({ page }: AuthenticateFnProps): Promise<string> {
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

  async logout({}: AuthenticateFnProps) {}
}
