import type { FriendLink } from '../schema/friend-links';
import type { StoredItem } from '../store/repo';
import type { ActivityHeatmapData } from '../services/heatmap';
import type { ResolvedFeaturedCategory } from '../services/featured-categories';
import type { PostFeedPage } from '../services/post-feed';
import type { ThemeSite } from '../services/theme-view';

export interface HomeProps {
  site: ThemeSite;
  feed: PostFeedPage;
  moments: StoredItem[];
  carousel: { title: string; href: string; image: string }[];
  featured: ResolvedFeaturedCategory[];
  heatmap?: ActivityHeatmapData;
  homeFriends: FriendLink[];
  popularPosts?: { title: string; href: string; views: number }[];
}
