const USERS = 110;
const URL = 'http://web-alb-1664073427.us-east-1.elb.amazonaws.com/query2.php';
const METHOD = 'POST';
const FORM = { selection: 'Q5' };
const EXPECT = 'Angola';

import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = { vus: USERS, duration: '10m' };

export default function () {
  const res = METHOD === 'POST' ? http.post(URL, FORM) : http.get(URL);
  check(res, {
    'status 200': (r) => r.status === 200,
    'has data': (r) => String(r.body).includes(EXPECT),
  });
  sleep(1);
}