import { Avatar } from "@mui/material";

// Decorative: the author's name is always written beside it.
export function AuthorAvatar({ name, size }: { name: string; size: number }) {
  return (
    <Avatar
      aria-hidden="true"
      sx={{ width: size, height: size, fontSize: Math.max(12, size / 2.6), fontWeight: 700, bgcolor: "primary.main", color: "primary.contrastText" }}
    >
      {(name || "U").charAt(0).toUpperCase()}
    </Avatar>
  );
}
