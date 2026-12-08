"use client";

import { useState } from "react";
import { LogOut, User } from "lucide-react";
import { useRouter } from "next/navigation";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { performLogout } from "@/utils/logout";

interface NavUserProps {
  user: {
    name: string;
    email: string;
    avatar?: string;
  };
}

/**
 * Header profile dropdown. "Log out" first asks for confirmation in a
 * modal; confirming hands off to the shared `performLogout()` utility
 * (which wipes storage + cookies then calls `signOut` with a hard
 * navigation). The modal is opened after the menu has closed, so Radix
 * does not leave `pointer-events: none` on the page.
 */
export function NavUser({ user }: NavUserProps) {
  const router = useRouter();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const initials = user.name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const handleLogout = async () => {
    setLoggingOut(true);
    await performLogout("/login");
  };

  const handleProfile = () => {
    router.push("/profile");
  };

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-2 rounded-lg p-2 hover:bg-accent focus:outline-none">
          <Avatar className="h-8 w-8 rounded-lg border border-admin-active/40">
            <AvatarImage src={user.avatar} alt={user.name} />
            <AvatarFallback className="rounded-lg bg-admin-active/20 text-admin-accent-text font-semibold">{initials}</AvatarFallback>
          </Avatar>
          <div className="hidden md:grid flex-1 text-left text-sm leading-tight text-admin-text">
            <span className="truncate font-semibold">{user.name}</span>
            <span className="truncate text-xs text-admin-faint">
              {user.email}
            </span>
          </div>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="min-w-56 rounded-lg"
        side="bottom"
        align="end"
        sideOffset={4}
      >
        <DropdownMenuLabel className="p-0 font-normal">
          <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
            <Avatar className="h-8 w-8 rounded-lg border border-admin-active/40">
              <AvatarImage src={user.avatar} alt={user.name} />
              <AvatarFallback className="rounded-lg bg-admin-active/20 text-admin-accent-text font-semibold">{initials}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-left text-sm leading-tight text-admin-text">
              <span className="truncate font-semibold">{user.name}</span>
              <span className="truncate text-xs text-admin-faint">
                {user.email}
              </span>
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleProfile}>
          <User className="mr-2 h-4 w-4" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          // Let the menu close first, then open the confirmation.
          onSelect={() => setTimeout(() => setConfirmLogout(true), 0)}
          className="text-destructive focus:text-destructive"
        >
          <LogOut className="mr-2 h-4 w-4" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <ConfirmDialog
      open={confirmLogout}
      onOpenChange={(o) => !loggingOut && setConfirmLogout(o)}
      title="Log out?"
      description="You will be signed out of the admin panel. Any changes you have not saved will be lost."
      confirmLabel="Log out"
      cancelLabel="Stay signed in"
      destructive
      loading={loggingOut}
      onConfirm={handleLogout}
    />
    </>
  );
}
