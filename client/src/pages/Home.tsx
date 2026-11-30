import { useQuery } from "@tanstack/react-query";
import axios from "axios";

async function fetchHealth(signal: AbortSignal) {
  const { data } = await axios.get<{ status?: string }>("/api/health", {
    signal,
    // 503 is also a health answer: the API is up, the database is not.
    validateStatus: (code) => code === 200 || code === 503,
  });
  return data.status ?? "unreachable";
}

export default function Home() {
  const { data, isPending, isError } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
  });
  const status = isPending ? "checking" : isError ? "unreachable" : data;

  return (
    <section>
      <h1 className="text-4xl font-extrabold tracking-tight">Dashboard</h1>
      <p className="mt-2 text-lg text-ink/70">API status: {status}</p>
    </section>
  );
}
