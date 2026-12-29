import { useRef } from 'react';
import type { FailedTest, RunDetail } from '../../../shared/types';
import { useFailedTests, useTestFailure } from '../api';
import { plural } from '../format';
import { openPictures } from '../images';
import { paths, type TestId, useRoute } from '../router';
import { useSpace } from '../space';
import { useKept, useKeptPlace } from '../turning';
import { Bones, Failure, RunIcon } from '../ui/bits';
import { Link } from '../ui/Link';

const FIRST = 20;

export function FailedTests({ run, watching = true }: { run: RunDetail; watching?: boolean }) {
  const found = useFailedTests(run, watching).data;
  const [all, setAll] = useKept(`all-tests/${run.id}`, false);
  if (!found || found.total === 0) return null;
  const { tests, total } = found;
  const shown = all ? tests : tests.slice(0, FIRST);
  return (
    <section className="failed-tests">
      <h2 className="run-error-name">
        <RunIcon state="failed" />
        {plural(total, 'failed test')}
      </h2>
      <ul>
        {shown.map((t) => (
          <TestRow key={`${t.run}/${t.id}`} run={run.id} test={t} />
        ))}
      </ul>
      {shown.length < tests.length && (
        <button type="button" className="failed-tests-more" onClick={() => setAll(true)}>
          Show {total > tests.length ? tests.length : `all ${total}`}
        </button>
      )}
      {all && total > tests.length && (
        <p className="failed-tests-more tone-muted">{total - tests.length} more not shown</p>
      )}
    </section>
  );
}

function TestRow({ run, test }: { run: number; test: FailedTest }) {
  const { pr } = useRoute();
  return (
    <li>
      <Link to={paths.test(run, test, pr)}>
        <span className="failed-test-name">
          <strong>{test.name}</strong> <span className="tone-muted">{test.suite}</span>
        </span>
        {test.message && <code>{test.message}</code>}
      </Link>
    </li>
  );
}

export function TestLog({ test }: { test: TestId }) {
  const { url } = useSpace();
  const query = useTestFailure(test);
  const pictures = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  useKeptPlace(`test/${test.run}/${test.id}`, log, query.data !== undefined);
  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={18} />;
  const { message, stack, pictures: files } = query.data;
  const open = (index: number) => {
    const images = [...(pictures.current?.querySelectorAll('img') ?? [])];
    openPictures(
      images.map((element) => ({ src: element.src, alt: element.alt, element })),
      index,
    );
  };
  return (
    <div className="scroll log" ref={log}>
      {message && <pre data-kind="error">{message}</pre>}
      {files.length > 0 && (
        <div className="test-pictures" ref={pictures}>
          {files.map((f, i) => (
            <button
              key={f.id}
              type="button"
              className="picture"
              aria-label={`Open image: ${f.name}`}
              onClick={() => open(i)}
            >
              <img
                src={url(`/tests/${test.run}/${test.id}/pictures/${f.id}?name=${encodeURIComponent(f.name)}`)}
                alt={f.name}
                decoding="async"
              />
            </button>
          ))}
        </div>
      )}
      {stack && <pre>{stack}</pre>}
      {!message && !stack && files.length === 0 && <p className="empty">No message</p>}
    </div>
  );
}

export function TestTitle({ test }: { test: TestId }) {
  const found = useTestFailure(test).data;
  if (!found) return null;
  return (
    <>
      <RunIcon state="failed" />
      <strong className="ellipsis">{found.name}</strong>
      <span className="ellipsis tone-muted">{found.suite}</span>
    </>
  );
}
