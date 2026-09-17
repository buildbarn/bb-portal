import { Flex, Row, Space, Table } from "antd";
import type React from "react";
import z from "zod";
import type {
  PaginationInfo,
  WorkerState,
} from "@/lib/grpc-client/buildbarn/buildqueuestate/buildqueuestate";
import { Route, type WorkerListStatus } from "@/routes/scheduler.worker";
import WorkersTablePageSelector from "../WorkersTablePageSelector";
import WorkersTableTypeSelector from "../WorkersTableTypeSelector";
import { columns } from "./Columns";

export const workerFilterSchema = z
  .string()
  .transform((str, ctx): unknown => {
    try {
      return JSON.parse(str);
    } catch (_e) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid JSON string",
      });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string(), z.string()));

type Props = {
  workerStatusFilter: WorkerListStatus;
  data: WorkerState[] | undefined;
  paginationInfo: PaginationInfo | undefined;
  isLoading: boolean;
  pageSize: number;
  workerFilter?: { [key: string]: string };
};

const WorkersTable: React.FC<Props> = ({
  workerStatusFilter,
  data,
  paginationInfo,
  isLoading,
  pageSize,
  // TODO: Update the state of the antd filter on the User ID column using workerFilter
}) => {
  const navigate = Route.useNavigate();

  const handleFilterChange = (value: WorkerListStatus) => {
    navigate({
      search: (prev) => ({
        ...prev,
        workerStatusFilter: value,
        cursor: undefined,
      }),
    });
  };

  const goToNextPage = () => {
    const lastId = data?.at(-1)?.id;
    if (!lastId) return;

    navigate({
      search: (prev) => ({
        ...prev,
        cursor: lastId,
      }),
    });
  };

  const goToFirstPage = () => {
    navigate({
      search: (prev) => ({
        ...prev,
        cursor: undefined,
      }),
    });
  };
  return (
    <Space orientation="vertical" style={{ width: "100%" }}>
      <Row>
        <Flex style={{ width: "100%" }} justify="space-between" wrap>
          <WorkersTableTypeSelector
            workerStatusFilter={workerStatusFilter}
            setWorkerStatusFilter={handleFilterChange}
          />
          {paginationInfo && (
            <WorkersTablePageSelector
              paginationInfo={paginationInfo}
              goToFirstPage={goToFirstPage}
              goToNextPage={goToNextPage}
              pageSize={pageSize}
            />
          )}
        </Flex>
      </Row>
      <Row>
        <Table
          columns={columns}
          loading={isLoading}
          bordered={true}
          style={{ width: "100%" }}
          dataSource={data}
          size="small"
          pagination={false}
          rowKey={(item) => Object.entries(item.id).sort().join(",")}
          locale={{
            emptyText:
              "No workers matching the given criteria found (that you have access to).",
          }}
          onChange={(_pagination, filters, _sorter, _extra) => {
            if (!filters.workerId?.at(0)) {
              navigate({
                search: (prev) => ({
                  ...prev,
                  workerFilter: undefined,
                }),
              });
            }
            const result = workerFilterSchema.safeParse(
              filters.workerId?.at(0)?.toString(),
            );
            if (result.data) {
              navigate({
                search: (prev) => ({
                  ...prev,
                  workerFilter: result.data,
                }),
              });
            }
          }}
        />
      </Row>
    </Space>
  );
};

export default WorkersTable;
