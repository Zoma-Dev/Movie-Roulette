export type MetadataStatus = "idle" | "loading" | "found" | "not_found" | "error";

export interface ItemRatings {
  hdrezka?: number;
  imdb?: number;
  rottenTomatoes?: number;
  kinopoisk?: number;
}

export interface ItemExternalLinks {
  imdb?: string;
  rottenTomatoes?: string;
  kinopoisk?: string;
}

export interface ItemMetadata {
  year?: number;
  mediaType?: string;
  posterPath?: string;
  hdrezkaPath?: string;
  ratings?: ItemRatings;
  links?: ItemExternalLinks;
}

export interface CollectionItem {
  id: string;
  title: string;
  excluded: boolean;
  queued?: boolean; // Absent in MVP collections.
  metadataStatus: MetadataStatus;
  metadata?: ItemMetadata | null;
}

export interface ParsedLine {
  title: string;
  excluded: boolean;
  queued?: boolean; // Absent in MVP collections.
}
