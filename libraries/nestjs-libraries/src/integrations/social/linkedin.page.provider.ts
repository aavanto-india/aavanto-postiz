import {
  AnalyticsData,
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import {
  LINKEDIN_API_VERSION,
  LINKEDIN_MEMBER_SCOPES,
  linkedinAuthScopes,
  linkedinPageCommentsEnabled,
  LinkedinProvider,
} from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import dayjs from 'dayjs';
import { Integration } from '@prisma/client';
import { Plug } from '@gitroom/helpers/decorators/plug.decorator';
import { timer } from '@gitroom/helpers/utils/timer';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';

@Rules(
  'LinkedIn can have maximum one attachment when selecting video, when choosing a carousel on LinkedIn minimum amount of attachment must be two, and only pictures, if uploading a video, LinkedIn can have only one attachment'
)
export class LinkedinPageProvider
  extends LinkedinProvider
  implements SocialProvider
{
  override identifier = 'linkedin-page';
  override name = 'LinkedIn Page';
  override isBetweenSteps = true;
  multiAdd = true;
  pageRequiredToPost = true;
  override refreshWait = true;
  // LinkedIn keeps 12 months of statistics, so the previous period loads too
  analyticsPreviousPeriod = true;
  override maxConcurrentJob = 2; // LinkedIn Page has professional posting limits
  // Aavanto patch: exactly the profile's list. A different list signs the
  // profile out at every page connect, and the pages at every profile connect.
  override scopes = linkedinAuthScopes();

  override editor = 'normal' as const;

  override async refreshToken(
    refresh_token: string
  ): Promise<AuthTokenDetails> {
    const {
      access_token: accessToken,
      expires_in,
      refresh_token: refreshToken,
    } = await (
      await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token,
          client_id: process.env.LINKEDIN_CLIENT_ID!,
          client_secret: process.env.LINKEDIN_CLIENT_SECRET!,
        }),
      })
    ).json();

    const { vanityName } = await (
      await fetch('https://api.linkedin.com/v2/me', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      })
    ).json();

    // Aavanto patch: /v2/me (r_basicprofile) instead of /v2/userinfo (openid),
    // so Community Management-only apps can connect.
    const { name, id, picture } = await this.fetchMemberProfile(accessToken);

    return {
      id,
      accessToken,
      refreshToken,
      expiresIn: expires_in,
      name,
      picture,
      username: vanityName,
    };
  }

  override async addComment(
    integration: Integration,
    originalIntegration: Integration,
    postId: string,
    information: any,
  ) {
    return super.addComment(
      integration,
      originalIntegration,
      postId,
      information,
      false
    );
  }

  override async repostPostUsers(
    integration: Integration,
    originalIntegration: Integration,
    postId: string,
    information: any
  ) {
    return super.repostPostUsers(
      integration,
      originalIntegration,
      postId,
      information,
      false
    );
  }

  override async generateAuthUrl() {
    const state = makeSecureId(6);
    const codeVerifier = makeSecureId(30);
    const url = `https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${
      process.env.LINKEDIN_CLIENT_ID
    }&redirect_uri=${encodeURIComponent(
      `${process.env.FRONTEND_URL}/integrations/social/linkedin-page`
    )}&state=${state}&scope=${encodeURIComponent(this.scopes.join(' '))}`;
    return {
      url,
      codeVerifier,
      state,
    };
  }

  @DashboardFunction()
  async companies(accessToken: string) {
    const { elements, ...all } = await (
      await fetch(
        'https://api.linkedin.com/v2/organizationalEntityAcls?q=roleAssignee&state=APPROVED&projection=(elements*(role,organizationalTarget~(localizedName,vanityName,logoV2(original~:playableStreams))))',
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
          },
        }
      )
    ).json();

    return (elements || [])
      .filter(
        (e: any) =>
          e['organizationalTarget~'] &&
          ['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR'].includes(e.role)
      )
      .map((e: any) => ({
        id: e.organizationalTarget.split(':').pop(),
        page: e.organizationalTarget.split(':').pop(),
        username: e['organizationalTarget~'].vanityName,
        name: e['organizationalTarget~'].localizedName,
        picture:
          e['organizationalTarget~'].logoV2?.['original~']?.elements?.[0]
            ?.identifiers?.[0]?.identifier,
      }));
  }

  async reConnect(
    id: string,
    requiredId: string,
    accessToken: string
  ): Promise<Omit<AuthTokenDetails, 'refreshToken' | 'expiresIn'>> {
    const information = await this.fetchPageInformation(accessToken, {
      page: requiredId,
    });

    return {
      id: information.id,
      name: information.name,
      accessToken: information.access_token,
      picture: information.picture,
      username: information.username,
    };
  }

  async fetchPageInformation(accessToken: string, params: { page: string }) {
    const pageId = params.page;
    // it goes into the url path: anything but an organization id (e.g.
    // "../me") makes LinkedIn answer with another kind of id
    if (!this.isPageId(String(pageId))) {
      throw new Error('Invalid LinkedIn page');
    }
    const data = await (
      await fetch(
        `https://api.linkedin.com/v2/organizations/${pageId}?projection=(id,localizedName,vanityName,logoV2(original~:playableStreams))`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      )
    ).json();

    return {
      id: data.id,
      name: data.localizedName,
      access_token: accessToken,
      picture:
        data?.logoV2?.['original~']?.elements?.[0]?.identifiers?.[0].identifier,
      username: data.vanityName,
    };
  }

  override async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const body = new URLSearchParams();
    body.append('grant_type', 'authorization_code');
    body.append('code', params.code);
    body.append(
      'redirect_uri',
      `${process.env.FRONTEND_URL}/integrations/social/linkedin-page`
    );
    body.append('client_id', process.env.LINKEDIN_CLIENT_ID!);
    body.append('client_secret', process.env.LINKEDIN_CLIENT_SECRET!);

    const {
      access_token: accessToken,
      expires_in: expiresIn,
      refresh_token: refreshToken,
      scope,
    } = await (
      await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      })
    ).json();

    // Aavanto patch: only the posting scopes are required, a page still
    // connects without the optional analytics and comment scopes
    this.checkScopes(LINKEDIN_MEMBER_SCOPES, scope);

    // Aavanto patch: /v2/me (r_basicprofile) instead of /v2/userinfo (openid),
    // so Community Management-only apps can connect.
    const { name, id, picture } = await this.fetchMemberProfile(accessToken);

    const { vanityName } = await (
      await fetch('https://api.linkedin.com/v2/me', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      })
    ).json();

    // without the member id every failed lookup would share one placeholder,
    // and with it the tokens of every channel connected that way
    if (!id) {
      throw new Error('Could not load the LinkedIn profile');
    }

    return {
      // namespaced placeholder so the in-between row never collides with the
      // personal LinkedIn channel row (same org + same member sub)
      id: `${this.identifier}_${id}`,
      accessToken,
      refreshToken,
      expiresIn,
      name,
      picture,
      username: vanityName,
    };
  }

  // Organization ids are numeric, the member id and its placeholder are not.
  isPageId(internalId: string) {
    return /^\d+$/.test(internalId);
  }

  // A channel that never finished the page step still carries the member id
  // (or its placeholder) from authenticate(), not an organization id.
  private checkPageId(id: string, integration: Integration) {
    if (integration?.inBetweenSteps || id.startsWith(`${this.identifier}_`)) {
      throw new BadBody(
        this.identifier,
        '{}',
        JSON.stringify({ id }),
        'This channel is not linked to a LinkedIn page. Please finish connecting it and select a page.'
      );
    }
  }

  override async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    this.checkPageId(id, integration);
    return super.post(id, accessToken, postDetails, integration, 'company');
  }

  // checkPostStatus / finalizePost are inherited as-is: the company context
  // travels inside pendingData (postType), set here once.
  override async postPending(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    this.checkPageId(id, integration);
    return super.postPending(
      id,
      accessToken,
      postDetails,
      integration,
      'company'
    );
  }

  override async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    return super.comment(
      id,
      postId,
      lastCommentId,
      accessToken,
      postDetails,
      integration,
      'company'
    );
  }

  analyticsDays() {
    return [7, 30, 90];
  }

  async analytics(
    id: string,
    accessToken: string,
    date: number,
    offset = 0
  ): Promise<AnalyticsData[]> {
    // offset moves the window back, its length stays `date` days
    const end = dayjs().subtract(offset, 'days');
    const endDate = end.unix() * 1000;
    const startDate = end.subtract(date, 'days').unix() * 1000;

    const { elements }: { elements: Root[]; paging: any } = await (
      await fetch(
        `https://api.linkedin.com/v2/organizationPageStatistics?q=organization&organization=${encodeURIComponent(
          `urn:li:organization:${id}`
        )}&timeIntervals=(timeRange:(start:${startDate},end:${endDate}),timeGranularityType:DAY)`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Linkedin-Version': LINKEDIN_API_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        }
      )
    ).json();

    const { elements: elements2 }: { elements: Root[]; paging: any } = await (
      await fetch(
        `https://api.linkedin.com/v2/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(
          `urn:li:organization:${id}`
        )}&timeIntervals=(timeRange:(start:${startDate},end:${endDate}),timeGranularityType:DAY)`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Linkedin-Version': LINKEDIN_API_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        }
      )
    ).json();

    const { elements: elements3 }: { elements: Root[]; paging: any } = await (
      await fetch(
        `https://api.linkedin.com/v2/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(
          `urn:li:organization:${id}`
        )}&timeIntervals=(timeRange:(start:${startDate},end:${endDate}),timeGranularityType:DAY)`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Linkedin-Version': LINKEDIN_API_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        }
      )
    ).json();

    const analytics = [...elements2, ...elements, ...elements3].reduce(
      (all, current) => {
        if (
          typeof current?.totalPageStatistics?.views?.allPageViews
            ?.pageViews !== 'undefined'
        ) {
          all['Page Views'].push({
            total: current.totalPageStatistics.views.allPageViews.pageViews,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });
        }

        if (
          typeof current?.followerGains?.organicFollowerGain !== 'undefined'
        ) {
          all['Organic Followers'].push({
            total: current?.followerGains?.organicFollowerGain,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });
        }

        if (typeof current?.followerGains?.paidFollowerGain !== 'undefined') {
          all['Paid Followers'].push({
            total: current?.followerGains?.paidFollowerGain,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });
        }

        if (typeof current?.totalShareStatistics !== 'undefined') {
          all['Clicks'].push({
            total: current?.totalShareStatistics.clickCount,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });

          all['Shares'].push({
            total: current?.totalShareStatistics.shareCount,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });

          all['Engagement'].push({
            total: current?.totalShareStatistics.engagement,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });

          all['Comments'].push({
            total: current?.totalShareStatistics.commentCount,
            date: dayjs(current.timeRange.start).format('YYYY-MM-DD'),
          });
        }

        return all;
      },
      {
        'Page Views': [] as any[],
        Clicks: [] as any[],
        Shares: [] as any[],
        Engagement: [] as any[],
        Comments: [] as any[],
        'Organic Followers': [] as any[],
        'Paid Followers': [] as any[],
      }
    );

    return Object.keys(analytics).map((key) => ({
      label: key,
      data: analytics[
        key as 'Page Views' | 'Organic Followers' | 'Paid Followers'
      ],
      percentageChange: 5,
      // every count is per day (followers are the day's gains), engagement
      // is the day's (clicks + likes + comments + shares) / impressions
      ...(key === 'Engagement'
        ? { average: true, ratio: true }
        : { aggregation: 'sum' as const }),
    }));
  }

  async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string,
    date: number
  ): Promise<AnalyticsData[]> {
    // Fetch lifetime share statistics for the specific post.
    // LinkedIn does not support time-bound statistics for specific share queries,
    // so no timeIntervals is sent and elements come back without a timeRange.
    const shareStatsUrl = `https://api.linkedin.com/v2/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(
      `urn:li:organization:${integrationId}`
    )}&shares=List(${encodeURIComponent(postId)})`;

    const { elements: shareElements }: { elements: PostShareStatElement[] } =
      await (
        await fetch(shareStatsUrl, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'LinkedIn-Version': LINKEDIN_API_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        })
      ).json();

    // Also fetch social actions (likes, comments, shares) for the specific post
    let socialActions: SocialActionsResponse | null = null;
    try {
      const socialActionsUrl = `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(
        postId
      )}`;
      socialActions = await (
        await fetch(socialActionsUrl, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'LinkedIn-Version': LINKEDIN_API_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        })
      ).json();
    } catch (e) {
      // Social actions may not be available for all posts
    }

    // Process share statistics into time series data
    const analytics = (shareElements || []).reduce(
      (all, current) => {
        if (typeof current?.totalShareStatistics !== 'undefined') {
          const dateStr = dayjs(current.timeRange?.start).format('YYYY-MM-DD');

          all['Impressions'].push({
            total: current.totalShareStatistics.impressionCount || 0,
            date: dateStr,
          });

          all['Unique Impressions'].push({
            total: current.totalShareStatistics.uniqueImpressionsCount || 0,
            date: dateStr,
          });

          all['Clicks'].push({
            total: current.totalShareStatistics.clickCount || 0,
            date: dateStr,
          });

          all['Likes'].push({
            total: current.totalShareStatistics.likeCount || 0,
            date: dateStr,
          });

          all['Comments'].push({
            total: current.totalShareStatistics.commentCount || 0,
            date: dateStr,
          });

          all['Shares'].push({
            total: current.totalShareStatistics.shareCount || 0,
            date: dateStr,
          });

          all['Engagement'].push({
            total: current.totalShareStatistics.engagement || 0,
            date: dateStr,
          });
        }
        return all;
      },
      {
        Impressions: [] as { total: number; date: string }[],
        'Unique Impressions': [] as { total: number; date: string }[],
        Clicks: [] as { total: number; date: string }[],
        Likes: [] as { total: number; date: string }[],
        Comments: [] as { total: number; date: string }[],
        Shares: [] as { total: number; date: string }[],
        Engagement: [] as { total: number; date: string }[],
      }
    );

    // If no time series data but we have social actions, create a single data point
    if (
      Object.values(analytics).every((arr) => arr.length === 0) &&
      socialActions
    ) {
      const today = dayjs().format('YYYY-MM-DD');
      analytics['Likes'].push({
        total: socialActions.likesSummary?.totalLikes || 0,
        date: today,
      });
      analytics['Comments'].push({
        total: socialActions.commentsSummary?.totalFirstLevelComments || 0,
        date: today,
      });
    }

    // Filter out empty analytics
    const result = Object.entries(analytics)
      .filter(([_, data]) => data.length > 0)
      .map(([label, data]) => ({
        label,
        data,
        percentageChange: 0,
        // engagement is a 0-1 ratio
        ...(label === 'Engagement' ? { average: true, ratio: true } : {}),
      }));

    return result as any;
  }

  // Aavanto patch: comments on the page's posts, for the MCP (triggerTool)
  // and the dashboard. Reading changes nothing. A reply is public and speaks
  // for the company, so it is only sent with approved=yes, which the caller
  // sets once a person has approved that exact text.
  private commentHeaders(accessToken: string) {
    return {
      'X-Restli-Protocol-Version': '2.0.0',
      'LinkedIn-Version': LINKEDIN_API_VERSION,
      Authorization: `Bearer ${accessToken}`,
    };
  }

  private async commentElements(
    accessToken: string,
    urn: string,
    count = 50
  ): Promise<LinkedinComment[]> {
    const { elements } = await (
      await this.fetch(
        `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(
          urn
        )}/comments?start=0&count=${count}`,
        { method: 'GET', headers: this.commentHeaders(accessToken) },
        'linkedin comments'
      )
    ).json();
    return (elements || []) as LinkedinComment[];
  }

  @Tool({
    description:
      "List the comments on this LinkedIn page's recent posts, newest posts first. Each comment says whether the page has already replied (pageReplied). Reading changes nothing on LinkedIn.",
    dataSchema: [
      {
        key: 'days',
        type: 'string',
        description: 'Only posts published in the last N days, default 14, at most 90',
      },
      {
        key: 'posts',
        type: 'string',
        description: 'How many recent posts to read, default 10, at most 20',
      },
      {
        key: 'unansweredOnly',
        type: 'string',
        description: '"true" lists only comments the page has not replied to yet',
      },
    ],
  })
  async listComments(
    accessToken: string,
    data: { days?: string; posts?: string; unansweredOnly?: string },
    internalId: string,
    integration?: Integration
  ): Promise<LinkedinPageCommentsOfPost[]> {
    this.checkPageId(internalId, integration as Integration);
    if (!this.isPageId(String(internalId))) {
      throw new Error('This channel is not a LinkedIn page');
    }
    if (!linkedinPageCommentsEnabled()) {
      throw new Error(
        'Page comments are off on this Postiz (LINKEDIN_PAGE_COMMENTS=false)'
      );
    }

    const days = Math.min(Math.max(parseInt(data?.days || '14', 10) || 14, 1), 90);
    const count = Math.min(Math.max(parseInt(data?.posts || '10', 10) || 10, 1), 20);
    const unansweredOnly = data?.unansweredOnly === 'true';
    const pageUrn = `urn:li:organization:${internalId}`;
    const since = dayjs().subtract(days, 'day').valueOf();

    const { elements: posts } = await (
      await this.fetch(
        `https://api.linkedin.com/rest/posts?author=${encodeURIComponent(
          pageUrn
        )}&q=author&count=${count}&sortBy=LAST_MODIFIED`,
        {
          method: 'GET',
          headers: {
            ...this.commentHeaders(accessToken),
            'X-RestLi-Method': 'FINDER',
          },
        },
        'linkedin page posts'
      )
    ).json();

    const result: LinkedinPageCommentsOfPost[] = [];
    for (const post of (posts || []) as LinkedinPagePost[]) {
      if ((post.publishedAt || post.createdAt || 0) < since) {
        continue;
      }

      const comments = await this.commentElements(accessToken, post.id);
      const list: LinkedinPageCommentsOfPost['comments'] = [];
      for (const comment of comments) {
        // the page's own comments (its replies at the top level) need no reply
        if (comment.actor === pageUrn) {
          continue;
        }

        const replies =
          comment.commentsSummary &&
          !comment.commentsSummary.aggregatedTotalComments &&
          !comment.commentsSummary.totalFirstLevelComments
            ? []
            : await this.commentElements(accessToken, comment.commentUrn, 20);
        const pageReplied = replies.some((r) => r.actor === pageUrn);
        if (unansweredOnly && pageReplied) {
          continue;
        }

        list.push({
          commentUrn: comment.commentUrn,
          postUrn: post.id,
          author: comment.actor,
          text: comment.message?.text || '',
          createdAt: comment.created?.time
            ? new Date(comment.created.time).toISOString()
            : undefined,
          pageReplied,
          replies: replies.map((r) => ({
            author: r.actor === pageUrn ? 'this page' : r.actor,
            text: r.message?.text || '',
          })),
        });
      }

      result.push({
        postUrn: post.id,
        url: `https://www.linkedin.com/feed/update/${post.id}`,
        publishedAt: new Date(post.publishedAt || post.createdAt).toISOString(),
        text: (post.commentary || '').slice(0, 300),
        comments: list,
      });
    }

    return result;
  }

  @Tool({
    description:
      'Reply to one comment as this LinkedIn page. The reply is public and speaks for the company: draft it first, show the person the exact text, and call this only after they approve it, with approved set to "yes". Never call it from an automatic or scheduled run.',
    dataSchema: [
      {
        key: 'commentUrn',
        type: 'string',
        description: 'The commentUrn from listComments',
      },
      {
        key: 'postUrn',
        type: 'string',
        description: 'The postUrn from listComments',
      },
      {
        key: 'text',
        type: 'string',
        description: 'The exact reply text the person approved, plain text, at most 1250 characters',
      },
      {
        key: 'approved',
        type: 'string',
        description: '"yes" only once the person approved this exact text',
      },
    ],
  })
  async replyToComment(
    accessToken: string,
    data: { commentUrn?: string; postUrn?: string; text?: string; approved?: string },
    internalId: string,
    integration?: Integration
  ): Promise<{ sent: boolean; id: string; url: string }> {
    this.checkPageId(internalId, integration as Integration);
    if (!this.isPageId(String(internalId))) {
      throw new Error('This channel is not a LinkedIn page');
    }
    if (!linkedinPageCommentsEnabled()) {
      throw new Error(
        'Page comments are off on this Postiz (LINKEDIN_PAGE_COMMENTS=false)'
      );
    }
    if (data?.approved !== 'yes') {
      throw new Error(
        'Not sent: a reply goes out only after the person approves the exact text (approved=yes)'
      );
    }

    const text = (data.text || '').trim();
    const commentUrn = (data.commentUrn || '').trim();
    const postUrn = (data.postUrn || '').trim();
    // the urns go into the url path and the body: only the shapes LinkedIn
    // gives in listComments are accepted
    if (
      !/^urn:li:comment:\(urn:li:(activity|share|ugcPost):\d+,\d+\)$/.test(
        commentUrn
      ) ||
      !/^urn:li:(share|ugcPost|activity):\d+$/.test(postUrn)
    ) {
      throw new Error('Use the commentUrn and postUrn that listComments gave');
    }
    if (!text || text.length > 1250) {
      throw new Error('The reply must have 1 to 1250 characters');
    }

    const response = await this.fetch(
      `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(
        commentUrn
      )}/comments`,
      {
        method: 'POST',
        headers: {
          ...this.commentHeaders(accessToken),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          actor: `urn:li:organization:${internalId}`,
          object: postUrn,
          parentComment: commentUrn,
          message: { text },
        }),
      },
      'linkedin comment reply'
    );

    return {
      sent: true,
      id: response.headers.get('x-restli-id') || '',
      url: `https://www.linkedin.com/feed/update/${postUrn}`,
    };
  }

  @Plug({
    identifier: 'linkedin-page-autoRepostPost',
    title: 'Auto Repost Posts',
    description:
      'When a post reached a certain number of likes, repost it to increase engagement (1 week old posts)',
    runEveryMilliseconds: 21600000,
    totalRuns: 3,
    fields: [
      {
        name: 'likesAmount',
        type: 'number',
        placeholder: 'Amount of likes',
        description: 'The amount of likes to trigger the repost',
        validation: /^\d+$/,
      },
    ],
  })
  async autoRepostPost(
    integration: Integration,
    id: string,
    fields: { likesAmount: string }
  ) {
    const {
      likesSummary: { totalLikes },
    } = await (
      await this.fetch(
        `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          headers: {
            'X-Restli-Protocol-Version': '2.0.0',
            'Content-Type': 'application/json',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
            Authorization: `Bearer ${integration.token}`,
          },
        }
      )
    ).json();

    if (totalLikes >= +fields.likesAmount) {
      await timer(2000);
      await this.fetch(`https://api.linkedin.com/rest/posts`, {
        body: JSON.stringify({
          author: `urn:li:organization:${integration.internalId}`,
          commentary: '',
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
          reshareContext: {
            parent: id,
          },
        }),
        method: 'POST',
        headers: {
          'X-Restli-Protocol-Version': '2.0.0',
          'Content-Type': 'application/json',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
          Authorization: `Bearer ${integration.token}`,
        },
      });
      return true;
    }

    return false;
  }

  @Plug({
    identifier: 'linkedin-page-autoPlugPost',
    title: 'Auto plug post',
    description:
      'When a post reached a certain number of likes, add another post to it so you followers get a notification about your promotion',
    runEveryMilliseconds: 21600000,
    totalRuns: 3,
    fields: [
      {
        name: 'likesAmount',
        type: 'number',
        placeholder: 'Amount of likes',
        description: 'The amount of likes to trigger the repost',
        validation: /^\d+$/,
      },
      {
        name: 'post',
        type: 'richtext',
        placeholder: 'Post to plug',
        description: 'Message content to plug',
        validation: /^[\s\S]{3,}$/g,
      },
    ],
  })
  async autoPlugPost(
    integration: Integration,
    id: string,
    fields: { likesAmount: string; post: string }
  ) {
    const {
      likesSummary: { totalLikes },
    } = await (
      await this.fetch(
        `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          headers: {
            'X-Restli-Protocol-Version': '2.0.0',
            'Content-Type': 'application/json',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
            Authorization: `Bearer ${integration.token}`,
          },
        }
      )
    ).json();

    if (totalLikes >= fields.likesAmount) {
      await timer(2000);
      await this.fetch(
        `https://api.linkedin.com/v2/socialActions/${decodeURIComponent(
          id
        )}/comments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${integration.token}`,
          },
          body: JSON.stringify({
            actor: `urn:li:organization:${integration.internalId}`,
            object: id,
            // a comment is plain text, the escaping of fixText is only for the
            // little text of a post and would be published as is (\_ in links)
            message: {
              text: fields.post,
            },
          }),
        }
      );
      return true;
    }

    return false;
  }
}

export interface Root {
  pageStatisticsByIndustryV2: any[];
  pageStatisticsBySeniority: any[];
  organization: string;
  pageStatisticsByGeoCountry: any[];
  pageStatisticsByTargetedContent: any[];
  totalPageStatistics: TotalPageStatistics;
  pageStatisticsByStaffCountRange: any[];
  pageStatisticsByFunction: any[];
  pageStatisticsByGeo: any[];
  followerGains: { organicFollowerGain: number; paidFollowerGain: number };
  timeRange: TimeRange;
  totalShareStatistics: {
    uniqueImpressionsCount: number;
    shareCount: number;
    engagement: number;
    clickCount: number;
    likeCount: number;
    impressionCount: number;
    commentCount: number;
  };
}

export interface TotalPageStatistics {
  clicks: Clicks;
  views: Views;
}

export interface Clicks {
  mobileCustomButtonClickCounts: any[];
  desktopCustomButtonClickCounts: any[];
}

export interface Views {
  mobileProductsPageViews: MobileProductsPageViews;
  allDesktopPageViews: AllDesktopPageViews;
  insightsPageViews: InsightsPageViews;
  mobileAboutPageViews: MobileAboutPageViews;
  allMobilePageViews: AllMobilePageViews;
  productsPageViews: ProductsPageViews;
  desktopProductsPageViews: DesktopProductsPageViews;
  jobsPageViews: JobsPageViews;
  peoplePageViews: PeoplePageViews;
  overviewPageViews: OverviewPageViews;
  mobileOverviewPageViews: MobileOverviewPageViews;
  lifeAtPageViews: LifeAtPageViews;
  desktopOverviewPageViews: DesktopOverviewPageViews;
  mobileCareersPageViews: MobileCareersPageViews;
  allPageViews: AllPageViews;
  careersPageViews: CareersPageViews;
  mobileJobsPageViews: MobileJobsPageViews;
  mobileLifeAtPageViews: MobileLifeAtPageViews;
  desktopJobsPageViews: DesktopJobsPageViews;
  desktopPeoplePageViews: DesktopPeoplePageViews;
  aboutPageViews: AboutPageViews;
  desktopAboutPageViews: DesktopAboutPageViews;
  mobilePeoplePageViews: MobilePeoplePageViews;
  desktopCareersPageViews: DesktopCareersPageViews;
  desktopInsightsPageViews: DesktopInsightsPageViews;
  desktopLifeAtPageViews: DesktopLifeAtPageViews;
  mobileInsightsPageViews: MobileInsightsPageViews;
}

export interface MobileProductsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface AllDesktopPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface InsightsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileAboutPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface AllMobilePageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface ProductsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopProductsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface JobsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface PeoplePageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface OverviewPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileOverviewPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface LifeAtPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopOverviewPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileCareersPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface AllPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface CareersPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileJobsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileLifeAtPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopJobsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopPeoplePageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface AboutPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopAboutPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobilePeoplePageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopCareersPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopInsightsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface DesktopLifeAtPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface MobileInsightsPageViews {
  pageViews: number;
  uniquePageViews: number;
}

export interface TimeRange {
  start: number;
  end: number;
}

// Post analytics interfaces
export interface PostShareStatElement {
  organizationalEntity: string;
  share: string;
  totalShareStatistics: {
    uniqueImpressionsCount: number;
    shareCount: number;
    engagement: number;
    clickCount: number;
    likeCount: number;
    impressionCount: number;
    commentCount: number;
  };
  timeRange?: TimeRange;
}

export interface SocialActionsResponse {
  likesSummary?: {
    totalLikes: number;
    likedByCurrentUser: boolean;
  };
  commentsSummary?: {
    totalFirstLevelComments: number;
    commentsState: string;
  };
}

// Aavanto patch: the parts of the Posts and Comments APIs listComments reads
interface LinkedinPagePost {
  id: string;
  commentary?: string;
  createdAt: number;
  publishedAt?: number;
}

interface LinkedinPageCommentsOfPost {
  postUrn: string;
  url: string;
  publishedAt: string;
  text: string;
  comments: {
    commentUrn: string;
    postUrn: string;
    author: string;
    text: string;
    createdAt?: string;
    pageReplied: boolean;
    replies: { author: string; text: string }[];
  }[];
}

interface LinkedinComment {
  actor: string;
  commentUrn: string;
  id: string;
  message?: { text?: string };
  created?: { time?: number };
  commentsSummary?: {
    aggregatedTotalComments?: number;
    totalFirstLevelComments?: number;
  };
}
