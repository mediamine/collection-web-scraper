import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WinstonLoggerService } from 'src/logger';
import { ArticleLinkProps, ArticleProps, AuthenticateFnProps, ScanFnProps, ScannerProps } from '../../types';

@Injectable()
export class GroupEService implements ScannerProps {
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
    await page.locator('div[data-testid="box-container"]').first().waitFor();

    // Find all articles under each sub-section
    const articles = [...(await page.locator('div[data-testid="box-container"] article').all())];

    // Extract & return all links, titles & descriptions for each article
    // TODO: Skip the pages having /cartoon in the urls
    return await Promise.all(
      articles.map(async (article) => {
        let link = '';
        try {
          link = await article.locator(page.locator('div[data-testid="grid-card-content"] > a').first()).getAttribute('href');
        } catch (e) {
          await this.logger.error('Unable to resolve article link');
        }
        let title = '';
        try {
          title = await article.locator(page.locator('h3')).innerText();
        } catch (e) {
          await this.logger.error('Unable to resolve article title');
        }
        return {
          link: `${url}${link}`,
          title,
          description: ''
        };
      })
    );
  }

  async scanHome({}: ScanFnProps): Promise<Array<ArticleLinkProps>> {
    return [];
  }

  async scanArticle({ page, url }: ScanFnProps): Promise<ArticleProps> {
    await this.logger.debug('Starting scanArticle');

    await page.goto(url, { timeout: 60000 });
    await page.locator('section.page-content').waitFor();

    // Article Text. Deliberately unfiltered: anonymously, a paywalled article still holds EVERY paragraph in the DOM
    // (2-8k chars) and hides all but the first three (a ~300-650 char teaser) with display:none, and textContent
    // reads straight through that. For now the scrape stores whatever text is in the DOM. See "Text hidden in the
    // DOM" in CLAUDE.md before switching to :visible.
    const textContents: Array<string> = ([] as Array<string>).concat(
      await page.locator('div.text-block > p').allTextContents(),
      await page.locator('div.text-block > div.paywall > p').allTextContents(),
      await page.locator('div[data-testid="body-paragraph"] > p').allTextContents()
    );

    return {
      text: textContents.join('')
    };
  }

  async logout({}: AuthenticateFnProps) {}
}
