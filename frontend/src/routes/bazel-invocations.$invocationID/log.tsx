import { createFileRoute } from "@tanstack/react-router";
import BuildLogsDisplay from "@/components/BuildLogsDisplay";
import { generatePageTitle } from "@/utils/generatePageTitle";

export const Route = createFileRoute("/bazel-invocations/$invocationID/log")({
  component: RouteComponent,
  head: (_ctx) => ({
    meta: [
      {
        title: generatePageTitle([
          "Invocation",
          "Log",
          _ctx.params.invocationID,
        ]),
      },
    ],
  }),
});

function RouteComponent() {
  const { invocationID } = Route.useParams();
  return <BuildLogsDisplay invocationId={invocationID} />;
}
