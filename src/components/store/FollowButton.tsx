"use client";

import Link from "next/link";
import { Bell, BellOff, Heart } from "lucide-react";
import { skipToken } from "@reduxjs/toolkit/query";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { useGetFollowQuery, useSetFollowMutation } from "@/Redux/api";

/** Follow a store to hear about its new listings; the bell mutes those notifications without unfollowing. */
export function FollowButton({ storeSlug }: { storeSlug: string }) {
  const { role, storeSlug: ownSlug } = useAuth();
  const { data } = useGetFollowQuery(role === "admin" ? skipToken : storeSlug);
  const [setFollow, { isLoading }] = useSetFollowMutation();
  if (role === "admin" || (role === "seller" && ownSlug === storeSlug)) return null;

  const followers = data?.followers ?? 0;
  const count = <span className="text-xs text-[var(--color-muted)]">{followers === 1 ? "1 follower" : `${followers} followers`}</span>;

  if (role === "guest") {
    return (
      <div className="flex items-center gap-2">
        <Link href="/login">
          <Button variant="outline" size="sm">
            <Heart size={16} /> Follow
          </Button>
        </Link>
        {count}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        variant={data?.following ? "secondary" : "outline"}
        size="sm"
        disabled={isLoading}
        onClick={() => setFollow({ slug: storeSlug, follow: !data?.following })}
      >
        <Heart size={16} className={data?.following ? "fill-current" : undefined} /> {data?.following ? "Following" : "Follow"}
      </Button>
      {data?.following && (
        <button
          type="button"
          disabled={isLoading}
          onClick={() => setFollow({ slug: storeSlug, notify: !data.notify })}
          title={data.notify ? "Turn off new-listing notifications" : "Turn on new-listing notifications"}
          aria-label={data.notify ? "Turn off notifications" : "Turn on notifications"}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-border)] text-slate-600 hover:bg-slate-50"
        >
          {data.notify ? <Bell size={16} /> : <BellOff size={16} />}
        </button>
      )}
      {count}
    </div>
  );
}
