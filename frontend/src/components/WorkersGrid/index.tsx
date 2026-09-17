import { useQuery } from "@tanstack/react-query";
import { Row, Space } from "antd";
import type React from "react";
import PortalAlert from "@/components/PortalAlert";
import WorkersInfo from "@/components/WorkersInfo";
import WorkersTable from "@/components/WorkersTable";
import { buildQueueStateClient } from "@/grpc/buildQueueStateClient";
import type {
  BuildQueueStateClient,
  DeepPartial,
  ListWorkersRequest,
  ListWorkersResponse,
  SizeClassQueueName,
  WorkerState,
} from "@/lib/grpc-client/buildbarn/buildqueuestate/buildqueuestate";
import {
  WorkerListStatus,
  type WorkerSearchParams,
} from "@/routes/scheduler.worker";

const LIST_WORKERS_PAGE_SIZE = 100;

const fetchWorkers = async (
  client: BuildQueueStateClient,
  workerStatusFilter: WorkerListStatus,
  sizeClassQueueName: SizeClassQueueName,
  paginationCursor?: WorkerState["id"],
  workerFilter?: Record<string, string>,
) => {
  const requestBody: DeepPartial<ListWorkersRequest> = {
    pageSize: LIST_WORKERS_PAGE_SIZE,
  };

  if (paginationCursor) {
    requestBody.startAfter = { workerId: paginationCursor };
  }
  switch (workerStatusFilter) {
    case WorkerListStatus.ALL:
      requestBody.filter = {
        all: sizeClassQueueName,
        workerIdPattern: workerFilter,
      };
      break;
    case WorkerListStatus.EXECUTING:
      requestBody.filter = {
        executing: {
          sizeClassQueueName: sizeClassQueueName,
        },
        workerIdPattern: workerFilter,
      };
      break;
  }

  return client.listWorkers(requestBody);
};

const WorkersGrid: React.FC<WorkerSearchParams> = ({
  workerStatusFilter,
  sizeClassQueueName,
  cursor,
  workerFilter,
}) => {
  const { data, isError, isLoading, error } = useQuery<ListWorkersResponse>({
    queryKey: [
      "listWorkers",
      workerStatusFilter,
      sizeClassQueueName,
      cursor,
      workerFilter,
    ],
    queryFn: () =>
      fetchWorkers(
        buildQueueStateClient,
        workerStatusFilter,
        sizeClassQueueName,
        cursor,
        workerFilter,
      ),
    placeholderData: (previousData, _) => previousData,
  });

  if (isError) {
    return (
      <PortalAlert
        showIcon
        type="error"
        title="Error fetching workers"
        description={
          error.message ||
          "Unknown error occurred while fetching data from the server."
        }
      />
    );
  }

  return (
    <Space orientation="vertical" size="middle" style={{ display: "flex" }}>
      <Row>
        <WorkersInfo sizeClassQueueName={sizeClassQueueName} />
      </Row>
      <Row>
        <WorkersTable
          workerStatusFilter={workerStatusFilter}
          data={data?.workers.map((value: WorkerState) => {
            // Size class queue is not included in
            // workerState, so we set it manually.
            return {
              ...value,
              currentOperation: value.currentOperation && {
                ...value.currentOperation,
                invocationName: {
                  ...value.currentOperation.invocationName,
                  sizeClassQueueName: sizeClassQueueName,
                  ids: value.currentOperation.invocationName?.ids ?? [],
                },
              },
            };
          })}
          paginationInfo={data?.paginationInfo}
          isLoading={isLoading}
          pageSize={LIST_WORKERS_PAGE_SIZE}
          workerFilter={workerFilter}
        />
      </Row>
    </Space>
  );
};

export default WorkersGrid;
