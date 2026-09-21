import { createFileRoute } from "@tanstack/react-router";
import { apolloClient } from "@/components/ApolloWrapper";
import { CompareCommandLineDisplay } from "@/components/CommandLine/compare";
import { getFragmentData } from "@/graphql/__generated__";
import { NotFoundError } from "@/main";
import { generatePageTitle } from "@/utils/generatePageTitle";
import {
  BAZEL_INVOCATION_COMMANDLINE_FRAGMENT,
  GET_BAZEL_INVOCATION_COMMANDLINE,
} from ".";

export const Route = createFileRoute(
  "/bazel-invocations/$invocationID/command-line/compare/$compareID",
)({
  component: RouteComponent,
  loader: async ({ params }) => {
    const [query, compareQuery] = await Promise.all([
      apolloClient.query({
        errorPolicy: "all",
        query: GET_BAZEL_INVOCATION_COMMANDLINE,
        variables: { invocationID: params.invocationID },
        fetchPolicy: "network-only",
      }),
      apolloClient.query({
        errorPolicy: "all",
        query: GET_BAZEL_INVOCATION_COMMANDLINE,
        variables: { invocationID: params.compareID },
        fetchPolicy: "network-only",
      }),
    ]);
    if (
      !query.data?.getBazelInvocation ||
      !compareQuery.data?.getBazelInvocation
    ) {
      throw new NotFoundError(
        "invocation",
        query.error?.message || compareQuery.error?.message,
      );
    }

    return {
      invocation: {
        ...getFragmentData(
          BAZEL_INVOCATION_COMMANDLINE_FRAGMENT,
          query.data.getBazelInvocation,
        ),
        id: params.invocationID,
      },
      compareInvocation: {
        ...getFragmentData(
          BAZEL_INVOCATION_COMMANDLINE_FRAGMENT,
          compareQuery.data.getBazelInvocation,
        ),
        id: params.compareID,
      },
    };
  },
  head: (ctx) => ({
    meta: [
      {
        title: generatePageTitle([
          "Command Compare",
          ctx.params.invocationID,
          ctx.params.compareID,
        ]),
      },
    ],
  }),
});

function RouteComponent() {
  const { invocation, compareInvocation } = Route.useLoaderData();
  return (
    <CompareCommandLineDisplay
      invocation={invocation}
      compareInvocation={compareInvocation}
    />
  );
}
