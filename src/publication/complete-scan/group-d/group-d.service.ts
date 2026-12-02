import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WinstonLoggerService } from 'src/logger';
import { ArticleLinkProps, ArticleProps, AuthenticateFnProps, ScanFnProps, ScannerProps } from '../../types';

@Injectable()
export class GroupDService implements ScannerProps {
  constructor(
    protected configService: ConfigService,
    protected logger: WinstonLoggerService
  ) {}

  // The Post, The Press & Waikato Times are scraped anonymously, so there is deliberately no login flow
  async authenticate({}: AuthenticateFnProps) {}

  async getLinks({ page, url }: ScanFnProps, section: string): Promise<Array<ArticleLinkProps>> {
    await this.logger.debug('Starting getLinks');

    // Navigate to the section page
    await page.getByRole('button', { name: 'Toggle navigation menu' }).waitFor();
    await page.getByRole('button', { name: 'Toggle navigation menu' }).click();

    await page.getByRole('link', { name: section, exact: true }).first().waitFor();
    await page.getByRole('link', { name: section, exact: true }).first().click();

    // Wait for page to load
    await page.locator('div.story-list-medium-container').first().waitFor();
    await page.locator('div.list-stories-frame > div.stories-block').waitFor();

    // Find all articles under each sub-section
    const articles = [
      ...(await page.locator('div.story-list-medium-container ion-card').all()),
      ...(await page.locator('div.list-stories-frame > div.stories-block ion-card').all())
    ];

    // Extract & return all links, titles & descriptions for each article
    // TODO: Skip the pages having /cartoon in the urls
    return await Promise.all(
      articles.map(async (article) => ({
        link: `${url}${await article.locator(page.locator('a').first()).getAttribute('href')}`,
        title: (await article.locator(page.locator('ion-card-title')).innerText()) as string,
        description: (await article.locator(page.locator('ion-card-content > .sf-desc')).innerText()) as string
      }))
    );
  }

  async scanHome({}: ScanFnProps): Promise<Array<ArticleLinkProps>> {
    return [];
  }

  async scanArticle({ page, url }: ScanFnProps): Promise<ArticleProps> {
    await this.logger.debug('Starting scanArticle');

    await page.goto(url, { timeout: 60000 });
    await page.locator('section.page-content').waitFor();

    // Article Text. Deliberately unfiltered: anonymously, a paywalled article still holds every paragraph in the DOM
    // and hides the premium ones with display:none, and this reads them anyway, because for now the scrape stores
    // whatever text is in the DOM. See "Text hidden in the DOM" in CLAUDE.md before switching to :visible.
    const textContents: Array<string> = ([] as Array<string>).concat(
      await page.locator('div.text-block > p').allTextContents(),
      await page.locator('div.text-block > div.paywall > p').allTextContents()
    );

    return {
      text: textContents.join('')
    };
  }

  async logout({}: AuthenticateFnProps) {}
}
