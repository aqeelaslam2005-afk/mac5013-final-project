# MAC5013 Final Project: Revised Architecture for Example Social Research Organization

- **Personal numbers:** d = 7, N = 110 users, B = USD 135 per month
- **Region:** us-east-1
- **Environment:** AWS Academy Cloud Architecting, Capstone Project lab

A PHP and MySQL website that serves global development statistics. This repository holds the CloudFormation template, the changed application code, the load tests with raw results, and the steps to rebuild the system.

## Architecture

| Tier | What is used |
|---|---|
| Entry | Internet-facing Application Load Balancer in the public subnets, HTTP 80 |
| Web | EC2 t2.micro servers in private subnets, in an Auto Scaling group created by CloudFormation |
| Database | Amazon RDS for MySQL, db.t3.micro, 20 GB, Single-AZ, private, encrypted |
| Credentials | AWS Secrets Manager (password managed by RDS) |
| Audit | Load balancer access logs in a private S3 bucket, with a lifecycle rule. CloudTrail is designed but not deployed (see Limitations) |

## Repository contents

| Path | Contents |
|---|---|
| `cloudformation/web-tier.yaml` | Launch template, Auto Scaling group and scaling policy |
| `cloudformation/cloudtrail-not-deployed.yaml` | CloudTrail design. The lab blocks it |
| `cloudformation/cloudfront-not-deployed.yaml` | CloudFront design for HTTPS. The lab blocks it |
| `app/` | PHP files changed for caching, and `app-config.example.php` |
| `load-test/` | `test.js` and the raw k6 output |
| `docs/ai-use.md` | How generative AI was used |
| `screenshots/` | Console evidence |

## How to deploy

### 1. Prerequisites

- An AWS Academy Capstone Project lab session, in us-east-1. The lab provides the VPC, public, private and database subnets, the NAT gateway, the example launch template and the IAM role `Inventory-App-Role`.
- Tag every resource with `Project`, `Owner` and `Environment`.

### 2. Security groups

| Name | Inbound rule | Source |
|---|---|---|
| ALBSG | HTTP 80, HTTPS 443 | 0.0.0.0/0 |
| Inventory-App (web servers) | HTTP 80, HTTPS 443 | ALBSG |
| ExampleDB-SG | MySQL 3306 | Inventory-App |

Port 443 is allowed but not used, because the site is HTTP only.

No SSH port is open. Administrators connect with Session Manager.

### 3. Database

Create an RDS for MySQL instance:

- Identifier `countries`, db.t3.micro, 20 GB, Single-AZ
- Username `admin`, password managed in AWS Secrets Manager
- Project VPC, database subnets, ExampleDB-SG, public access off
- Initial database name `countries`
- Encryption on, automated backups on

### 4. Load balancer

1. Create a target group `web-tg`: type Instances, HTTP 80. Do not register any targets.
2. Create an internet-facing Application Load Balancer in the public subnets with ALBSG. Forward HTTP 80 to `web-tg`.

### 5. Import the data

From a web server, connected with Session Manager:

```bash
cd /tmp
wget https://aws-tc-largeobjects.s3.us-west-2.amazonaws.com/CUR-TF-200-ACACAD-3-113230/22-lab-Capstone-project/s3/Countrydatadump.sql
mysql -h YOUR-DB-ENDPOINT -u admin -p countries < Countrydatadump.sql
mysql -h YOUR-DB-ENDPOINT -u admin -p countries -e "SELECT COUNT(*) FROM countrydata_final;"
```

The count should be 214.

### 6. Application changes and server image

1. On a web server, copy the files from `app/` to `/var/www/html/`.
2. Create `/var/www/app-config.php` from `app/app-config.example.php`, with your database endpoint and secret name. This file holds no password. The password is read from Secrets Manager.
3. Check the cache. The first request should return `X-Cache: MISS` and the second `X-Cache: HIT`:

```bash
for i in 1 2; do curl -s -D - -o /dev/null -d selection=Q3 http://localhost/query2.php | grep -i x-cache; done
```

4. Create an image of the server: EC2, Actions, Image and templates, Create image.

What changed in the code:

| File | Change |
|---|---|
| `query2.php` | Saves each query result as an HTML file in the server's temporary folder and reuses it for 5 minutes. Only the five known queries are accepted, and error pages are not saved. The `X-Cache` header shows `HIT` or `MISS`. |
| `get-parameters.php` | Reads the region, database endpoint and secret name from `/var/www/app-config.php`. The original looked these up through the instance metadata, RDS and Secrets Manager services on every request. It also no longer writes the database settings to the error log. |
| `lifeexpectancy.php` | Uses the same connection variables as the other query pages. |

On a cache hit, the server does not contact Secrets Manager or the database. Each server keeps its own cache.

### 7. Web tier with CloudFormation

1. CloudFormation, Create stack, upload `cloudformation/web-tier.yaml`.
2. Enter the parameters:

| Parameter | Value |
|---|---|
| `AmiId` | The image from step 6 |
| `PrivateSubnets` | Private Subnet 1 and Private Subnet 2 |
| `WebSecurityGroup` | The web security group (`Inventory-App`) |
| `TargetGroupArn` | The ARN of `web-tg` |
| `InstanceProfile` | Keep the default, `Inventory-App-Role` |
| `DbEndpoint` | The RDS endpoint |
| `SecretName` | The RDS secret name, which starts with `rds!db-` |
| `OwnerName` | Your name, for the Owner tag |
| `CpuTarget` | Average CPU % that triggers scaling. Default 60 |

The template runs 2 servers and scales up to 4. At launch, each server writes its own `/var/www/app-config.php` from these values.

3. Wait for `CREATE_COMPLETE`, then check that the targets in `web-tg` are healthy.
4. Delete any earlier Auto Scaling group.

### 8. Audit logs

1. Create an S3 bucket with Block Public Access on.
2. Add a lifecycle rule that deletes objects after 365 days, and a bucket policy that lets Elastic Load Balancing write logs.
3. Turn on load balancer access logs to this bucket.
4. CloudTrail cannot be created in the lab. In an account that allows it, deploy `cloudformation/cloudtrail-not-deployed.yaml`.

## How to run the load test

On an Amazon Linux 2023 instance in a public subnet:

```bash
sudo dnf install -y https://dl.k6.io/rpm/repo.rpm
sudo dnf install -y k6
k6 run --summary-export=after.json test.js | tee after.txt
```

Set your load balancer's DNS name in `test.js` first.

## Results

Same test before and after: 110 virtual users for 10 minutes, posting `selection=Q5` to `query2.php`.

| Measure | Before | After |
|---|---|---|
| p95 response time | 2.62 s | 5.45 ms |
| Failed requests | 70.02% | 0.00% |
| Requests per second | 46.25 | 109.54 |
| Total requests | 27,893 | 65,780 |

Raw files are in `load-test/`.

### Auto Scaling (P2)

The template scales from 2 to 4 servers when average CPU passes `CpuTarget`.

[PLACEHOLDER: add `screenshots/asg-activity.png` (server added, then removed by the scaling policy) and `screenshots/asg-cpu-graph.png`]

| Event | Time (UTC) |
|---|---|
| Load started | [PLACEHOLDER] |
| New server healthy | [PLACEHOLDER] |
| Extra server removed | [PLACEHOLDER] |

## Restore the database

1. RDS, Actions, Restore to point in time, latest restorable time. Use the same subnets and ExampleDB-SG.
2. When the copy is available, update the CloudFormation stack with the new `DbEndpoint`. Then start an instance refresh on the Auto Scaling group, so new servers pick it up.
3. Run a query on the website.
4. Switch back to the original endpoint and delete the copy.

## Clean up

1. Delete the CloudFormation stack.
2. Delete the load balancer and target group.
3. Delete the database and any restored copy.
4. Terminate the load-test instance.
5. Deregister the image and delete its snapshot.

## Limitations

- **CloudTrail is not deployed.** The lab role is denied `cloudtrail:CreateTrail` ("no identity-based policy allows the cloudtrail:CreateTrail action"). The intended setup is in `cloudformation/cloudtrail-not-deployed.yaml`. To test it in production, deploy it, change a security group tag, and check that the event appears in the bucket.
- **The site is HTTP only.** The lab role is denied `cloudfront:CreateDistribution` ("no identity-based policy allows the cloudfront:CreateDistribution action"). The intended setup is in `cloudformation/cloudfront-not-deployed.yaml`. To test it in production, deploy it, open the `HttpsUrl` output, run a query, and check that an `http://` address redirects to `https://`. Traffic between CloudFront and the load balancer would still be HTTP until the load balancer has its own certificate.
- **The database runs in one Availability Zone.** If that zone fails, the site cannot run new queries until the database is recovered.
- **Each server has its own cache.** Results can be up to 5 minutes old.

## Sources

The original PHP application and data come from the AWS Academy Capstone Project and belong to Amazon Web Services. Only the files changed for this project are included here. Use of generative AI is declared in `docs/ai-use.md`.
