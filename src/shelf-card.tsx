/** @jsxImportSource @openrin/jsx */
import type { ThemeSiteViewModel } from "@openrin/theme-sdk";
import { Icon } from "@openrin/ui/ssr";
import { ExternalLink } from "lucide";
import type { MediaShelfTranslationKey } from "./i18n/index.ts";
import type { MediaShelfItem, ShelfCategory, ShelfStatus } from "./lib/types.ts";

export const CATEGORY_LABEL_KEY: Record<ShelfCategory, MediaShelfTranslationKey> = {
  anime: "mediaShelf.categoryAnime",
  book: "mediaShelf.categoryBook",
  movie: "mediaShelf.categoryMovie",
  game: "mediaShelf.categoryGame",
};

export const STATUS_LABEL_KEY: Record<ShelfStatus, MediaShelfTranslationKey> = {
  watching: "mediaShelf.statusWatching",
  completed: "mediaShelf.statusCompleted",
  wishlist: "mediaShelf.statusWishlist",
  dropped: "mediaShelf.statusDropped",
};

function getCoverInitial(title: string): string {
  const trimmed = title.trim();
  return trimmed ? Array.from(trimmed)[0]!.toUpperCase() : "·";
}

function clampRating(rating: number): number {
  return Math.max(0, Math.min(5, Math.trunc(rating)));
}

export function ShelfPosterCard({
  item,
  site,
}: {
  item: MediaShelfItem;
  site: ThemeSiteViewModel;
}) {
  const rating = clampRating(item.rating);
  const pct =
    item.totalProgress > 0
      ? Math.min(100, Math.round((item.progress / item.totalProgress) * 100))
      : 0;
  const progressLabel =
    item.totalProgress > 0
      ? site.t("mediaShelf.progressFmt", {
          progress: item.progress,
          total: item.totalProgress,
        })
      : item.progress > 0
        ? site.t("mediaShelf.progressOnly", { progress: item.progress })
        : "";
  const hasMetrics = rating > 0 || Boolean(progressLabel);

  return (
    <article class="rin-shelf-card" data-shelf-card="">
      <div class="rin-shelf-cover">
        {item.coverUrl ? (
          <img
            src={item.coverUrl}
            alt={item.title}
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
          />
        ) : (
          <span class="rin-shelf-cover-fallback" aria-hidden="true">
            {getCoverInitial(item.title)}
          </span>
        )}
      </div>

      <div class="rin-shelf-body">
        <div class="rin-shelf-head">
          <h2 class="rin-shelf-title">
            {item.externalUrl ? (
              <a
                class="rin-shelf-title-link"
                href={item.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {item.title}
                <Icon icon={ExternalLink} size={13} class="rin-shelf-title-icon" />
              </a>
            ) : (
              item.title
            )}
          </h2>
          <div class="rin-shelf-meta-pill">
            <span class="rin-shelf-meta-cat">{site.t(CATEGORY_LABEL_KEY[item.category])}</span>
            <span class={`rin-shelf-status is-${item.status}`}>
              {site.t(STATUS_LABEL_KEY[item.status])}
            </span>
          </div>
        </div>

        {hasMetrics ? (
          <div class="rin-shelf-metrics">
            {rating > 0 ? (
              <div
                class="rin-shelf-stars"
                role="img"
                aria-label={site.t("mediaShelf.ratingStars", { count: item.rating })}
              >
                <span class="rin-shelf-stars-filled" aria-hidden="true">
                  {"★".repeat(rating)}
                </span>
                {rating < 5 ? (
                  <span class="rin-shelf-stars-empty" aria-hidden="true">
                    {"☆".repeat(5 - rating)}
                  </span>
                ) : null}
              </div>
            ) : null}

            {progressLabel ? (
              <div class="rin-shelf-progress">
                {item.totalProgress > 0 ? (
                  <div class="rin-shelf-progress-track">
                    <div class="rin-shelf-progress-bar" style={`width:${pct}%`} />
                  </div>
                ) : null}
                <span class="rin-shelf-progress-text">{progressLabel}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {item.note ? <p class="rin-shelf-note">{item.note}</p> : null}
      </div>
    </article>
  );
}
