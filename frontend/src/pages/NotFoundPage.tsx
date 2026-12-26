import { Link } from "react-router";
import { EmptyState } from "../components/ui";
import { homeFor, useAuth } from "../lib/auth";
import { useTitle } from "../lib/hooks";

export default function NotFoundPage() {
  const { user } = useAuth();
  useTitle("Halaman tidak ditemukan");
  return (
    <EmptyState
      title="Halaman tidak ditemukan"
      text="Alamat yang kamu buka tidak ada atau sudah dipindah."
      action={
        <Link to={user ? homeFor(user.role) : "/"} className="text-sm font-medium text-brand-700 underline underline-offset-2">
          Kembali ke beranda
        </Link>
      }
    />
  );
}
