// A pager's view model whose state reads and writes as plain properties: reading one in an effect
// follows it, writing one runs what follows it, and `pager.$key` is the key's signal or computed
// (for `sub()`). Each key is a native accessor pair over its `$key` field (README "State patterns");
// `page` and `pages` have only a getter, over a computed: read only. The methods read through the
// accessors: call them from event handlers (in an effect, their reads would subscribe it).
//
//   const pager = new Pager(20);
//   pager.total = items.length;
//   effect(() => {
//     label.textContent = `page ${pager.page + 1} of ${pager.pages}`;
//   });
//   next.onclick = () => pager.next();
//   sub(pager.$offset, (offset) => {
//     history.replaceState(null, "", `?offset=${offset}`);
//   });

import { batch, type Computed, computed, get, set, type Signal, signal } from "stage1";

export class Pager {
  public readonly $offset = signal(0);
  public readonly $limit: Signal<number>;
  public readonly $total = signal(0);
  // Computeds read lazily: after the constructor has set $limit
  public readonly $page: Computed<number> = computed(() => Math.floor(this.offset / this.limit));
  public readonly $pages: Computed<number> = computed(() =>
    Math.max(1, Math.ceil(this.total / this.limit)),
  );

  public constructor(limit = 10) {
    this.$limit = signal(limit);
  }

  /** The first item shown, from 0. */
  public get offset(): number {
    return get(this.$offset);
  }

  public set offset(value: number) {
    set(this.$offset, value);
  }

  /** How many items a page shows. */
  public get limit(): number {
    return get(this.$limit);
  }

  public set limit(value: number) {
    set(this.$limit, value);
  }

  /** How many items there are. */
  public get total(): number {
    return get(this.$total);
  }

  public set total(value: number) {
    set(this.$total, value);
  }

  /** The page shown, from 0. */
  public get page(): number {
    return get(this.$page);
  }

  /** How many pages the items fill (at least 1). */
  public get pages(): number {
    return get(this.$pages);
  }

  /** Shows `page`, clamped to the pages there are. */
  public go(page: number): void {
    this.offset = (page < 0 ? 0 : Math.min(page, this.pages - 1)) * this.limit;
  }

  public next(): void {
    this.go(this.page + 1);
  }

  public prev(): void {
    this.go(this.page - 1);
  }

  /** Shows `limit` items per page, from the page that holds the first item shown. */
  public resize(limit: number): void {
    // One batch: what reads both runs once, and never sees one written without the other
    batch(() => {
      this.offset = Math.floor(this.offset / limit) * limit;
      this.limit = limit;
    });
  }
}
