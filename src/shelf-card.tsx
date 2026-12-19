/** @jsxImportSource @openrin/jsx */
import type { ThemeSiteViewModel } from "@openrin/theme-sdk";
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

function renderStarsText(rating: number): string {
  const clamped = Math.max(0, Math.min(5, Math.trunc(rating)));
  return "★".repeat(clamped) + "☆".repeat(5 - clamped);
}

export function ShelfPosterCard({ item, site }: { item: MediaShelfItem; site: ThemeSiteViewModel }) {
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
        <div class="rin-shelf-cover-badges">
          <span class="rin-shelf-badge">{site.t(CATEGORY_LABEL_KEY[item.category])}</span>
          <span class="rin-shelf-badge is-status">{site.t(STATUS_LABEL_KEY[item.status])}</span>
        </div>
      </div>

      <div class="rin-shelf-body">
        <h2 class="rin-shelf-title">
          {item.externalUrl ? (
            <a href={item.externalUrl} target="_blank" rel="noopener noreferrer">
              {item.title}
            </a>
          ) : (
            item.title
          )}
        </h2>

        {item.rating > 0 ? (
          <div
            class="rin-shelf-stars"
            aria-label={site.t("mediaShelf.ratingStars", { count: item.rating })}
          >
            {renderStarsText(item.rating)}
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

        {item.note ? <p class="rin-shelf-note">{item.note}</p> : null}

        {item.externalUrl ? (
          <div class="rin-shelf-card-foot">
            <a
              href={item.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="rin-shelf-ext-link"
            >
              {site.t("mediaShelf.externalLinkLabel")}
            </a>
          </div>
        ) : null}
      </div>
    </article>
  );
}
