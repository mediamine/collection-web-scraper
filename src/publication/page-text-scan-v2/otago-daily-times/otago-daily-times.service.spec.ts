import { createMockPage, MockPage } from 'src/testing/mock-playwright';
import { createServiceModule } from 'src/testing/scraper-testing';
import { OtagoDailyTimesService } from './otago-daily-times.service';

const ARTICLE_URL = 'https://www.odt.co.nz/news/dunedin/one';
const ARTICLE_BODY = 'div.article-body p:not(.paywallbox)';
// The paywall modal only — Piano's promo ribbons are offer- iframes too, and aren't the paywall
const OFFER = '.tp-modal iframe[id^="offer-"]';

describe('OtagoDailyTimesService', () => {
  let service: OtagoDailyTimesService;
  let logger: Awaited<ReturnType<typeof createServiceModule>>['logger'];
  let page: MockPage;

  beforeEach(async () => {
    ({ service, logger } = await createServiceModule(OtagoDailyTimesService));
    page = createMockPage();
  });

  it('sets its logger context', () => {
    expect(logger.setContext).toHaveBeenCalledWith(OtagoDailyTimesService.name);
  });

  it('is scraped anonymously, so authenticate and logout do nothing', async () => {
    await expect(service.authenticate({ page })).resolves.toBeUndefined();
    await expect(service.logout({ page })).resolves.toBeUndefined();

    // No header, dialog or Piano login form is touched, and no session is released
    expect(page.goto).not.toHaveBeenCalled();
    expect(page.locator).not.toHaveBeenCalled();
    expect(page.getByRole).not.toHaveBeenCalled();
    expect(page.frameLocator).not.toHaveBeenCalled();
  });

  it('discovers no links of its own', async () => {
    await expect(service.scanHome({ page, url: ARTICLE_URL })).resolves.toEqual([]);
  });

  describe('scanArticle', () => {
    let now: jest.SpyInstance;

    beforeEach(() => {
      now = jest.spyOn(Date, 'now').mockReturnValue(0);
    });

    it('waits for the body to stop growing before reading it', async () => {
      page
        .locatorFor(ARTICLE_BODY)
        .allTextContents.mockResolvedValueOnce([])
        .mockResolvedValueOnce(['Standfirst. '])
        .mockResolvedValue(['Standfirst. ', 'The rest of the article.']);

      await expect(service.scanArticle({ page, url: ARTICLE_URL })).resolves.toEqual({ text: 'Standfirst. The rest of the article.' });

      expect(page.goto).toHaveBeenCalledWith(ARTICLE_URL, { waitUntil: 'domcontentloaded' });
      // Three reads while the body fills, then three more of the same length before it counts as settled
      expect(page.locatorFor(ARTICLE_BODY).allTextContents).toHaveBeenCalledTimes(6);
      expect(page.waitForTimeout).toHaveBeenCalledTimes(5);
      expect(page.waitForTimeout).toHaveBeenCalledWith(250);
    });

    it('settles after the next three reads when the body is complete on the first', async () => {
      page.locatorFor(ARTICLE_BODY).allTextContents.mockResolvedValue(['Complete.']);

      await expect(service.scanArticle({ page, url: ARTICLE_URL })).resolves.toEqual({ text: 'Complete.' });
      expect(page.locatorFor(ARTICLE_BODY).allTextContents).toHaveBeenCalledTimes(4);
    });

    it('keeps what rendered once 20 seconds pass without the body settling', async () => {
      now.mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(20000);
      page.locatorFor(ARTICLE_BODY).allTextContents.mockResolvedValue(['Still loading']);

      await expect(service.scanArticle({ page, url: ARTICLE_URL })).resolves.toEqual({ text: 'Still loading' });
      expect(page.locatorFor(ARTICLE_BODY).allTextContents).toHaveBeenCalledTimes(1);
    });

    it('refuses an article whose body never filled', async () => {
      now.mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(20000);

      await expect(service.scanArticle({ page, url: ARTICLE_URL })).rejects.toThrow(
        `Article body never filled — paywall-locked: ${ARTICLE_URL}`
      );
    });

    it('refuses a premium article, whose subscription offer is on screen, rather than persist a teaser', async () => {
      page = createMockPage({ [OFFER]: { count: 1 }, [ARTICLE_BODY]: { allTextContents: ['Teaser only.'] } });

      await expect(service.scanArticle({ page, url: ARTICLE_URL })).rejects.toThrow(
        `Subscription offer still showing — article is paywalled: ${ARTICLE_URL}`
      );
    });
  });
});
