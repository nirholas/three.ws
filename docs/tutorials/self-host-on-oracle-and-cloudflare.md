# Self-host on Oracle Cloud behind a Cloudflare Tunnel, step by step

This tutorial puts a web app on an Oracle Cloud server and serves it to the world through a Cloudflare Tunnel. It is how three.ws itself runs since December 2026, written from the move we made under pressure, including the mistakes. It works for a fork of three.ws and for any app that runs in Docker.

What you end up with:

```
visitor -> Cloudflare (DNS, TLS, caching, DDoS protection)
               |
               |  outbound-only tunnel, started from your server
               v
        one Oracle Cloud server
          - cloudflared container (the tunnel connector)
          - app container (your site)
```

Why this shape:

- **No open ports.** The server never accepts web traffic directly. `cloudflared` dials out to Cloudflare and traffic comes back through that connection, so there is no origin IP to attack and no firewall rule to get wrong.
- **TLS and DNS are handled for you.** Cloudflare issues and renews the certificate at its edge.
- **The compute is free or cheap.** Oracle's Always Free tier includes an Ampere A1 allowance of 4 CPU cores and 24 GB of memory, which is more than most free tiers offer.
- **It survives reboots.** Docker restarts both containers on boot.

What you need: an Oracle Cloud account, a domain on Cloudflare (the free plan is enough), a terminal with `ssh`, and about an hour, mostly waiting for builds.

---

## What we learned the hard way

Read this before you start. Each point cost three.ws downtime.

1. **A cloud shell or dev box is not a host.** We ran the site from a browser cloud shell as a stopgap. It restarts on its own and wipes Docker each time, and every restart was an outage plus a 20 minute rebuild.
2. **Don't put a Free-plan Cloudflare Worker in front of the whole site.** Workers Free allows 100,000 requests a day. Past that, Cloudflare answers every visitor with **error 1027** and a 429 status. Setting the route to "fail open" did not prevent it for us. Use a Worker for specific paths, or move to Workers Paid first.
3. **Oracle's Always Free capacity is not guaranteed.** In smaller regions, Ampere A1 launches can fail with "Out of host capacity" for days. Plan for it: choose your home region carefully (step 1), keep a retry loop running, and know your paid fallback.
4. **One retry loop per account.** Oracle rate-limits launch calls per tenancy. Two loops, for example one in Oracle's Cloud Shell and one on your laptop, just collect "Too many requests" errors.
5. **Have something outside your stack watch the site.** Our own alerts ran inside the app, so when the app was down nothing alerted. A free external uptime monitor, or a cron on a different machine that curls the homepage, is enough.

---

## Step 1: create the Oracle Cloud account and choose the home region

Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/).

**Your home region is permanent, and Always Free resources exist only there.** Larger regions with several availability domains tend to have more Ampere capacity than small single-domain regions. If most of your users are in one area, pick a large region near them.

New accounts start with a 30-day Free Trial with credit for paid resources. When it ends, paid resources are stopped unless you upgrade.

Two settings worth changing early:

1. **Upgrade to Pay As You Go** (Billing & Cost Management, then Upgrade and Manage Payment). Always Free resources stay free, but Ampere capacity is handed out far more readily to Pay As You Go accounts, and they are exempt from the idle reclamation that can take back a quiet free instance.
2. **Create a budget alert** (Billing & Cost Management, then Budgets). Set the amount to 1 in your currency, choose an actual spend alert at 100%, and add your email. Then you hear about any charge the day it happens.

## Step 2: pick a machine size

| Shape | Architecture | Cost | Good for |
| --- | --- | --- | --- |
| `VM.Standard.A1.Flex` | Arm64 (Ampere) | Free up to 4 cores and 24 GB in total, split across one or more instances | Almost everything, if your region has capacity |
| `VM.Standard.E2.1.Micro` | x86_64 | Free (two of them) | Tiny services only: 1 GB of memory and a fraction of a core |
| `VM.Standard.E5.Flex` | x86_64 | Paid per core and GB, or covered by trial credit | A fallback that is usually available |

Size from measurement, not guesswork. On a machine where the app already runs:

```bash
docker stats --no-stream
```

Build memory matters more than runtime memory. The three.ws server runs in about 1 GB, but its build wants several times that. Give the server enough memory plus a swap file, and the build will not fall over.

For three.ws we use 2 cores and 16 GB. An A1 instance with 1 core and 6 GB is enough to run it once built.

## Step 3: give your terminal access to Oracle (optional but recommended)

The console works for everything below, but the OCI CLI lets you script launches and run the capacity retry loop.

1. Install the CLI: `bash -c "$(curl -fsSL https://raw.githubusercontent.com/oracle/oci-cli/master/scripts/install/install.sh)"`
2. Generate an API key on your machine, so the private key never leaves it:

   ```bash
   mkdir -p ~/.oci && chmod 700 ~/.oci
   openssl genrsa -out ~/.oci/oci_api_key.pem 2048 && chmod 600 ~/.oci/oci_api_key.pem
   openssl rsa -pubout -in ~/.oci/oci_api_key.pem -out ~/.oci/oci_api_key_public.pem
   cat ~/.oci/oci_api_key_public.pem
   ```

3. In the console, open your profile (top right), then **My profile**, then **API keys**, then **Add API key**, then **Paste a public key**. Paste the public key and click **Add**.
4. Oracle shows a configuration file preview. Save it as `~/.oci/config` and set `key_file=~/.oci/oci_api_key.pem`.
5. Check it works: `oci iam availability-domain list`.

## Step 4: create the network

In the console: **Networking**, then **Virtual cloud networks**, then **Start VCN Wizard**, then **Create VCN with Internet Connectivity**. Accept the defaults.

That gives you a public subnet with an internet gateway. Because the tunnel is outbound-only, the only inbound rule you need is ssh (port 22). To be stricter, edit the subnet's security list so port 22 accepts only your own IP address.

## Step 5: launch the server

In the console: **Compute**, then **Instances**, then **Create instance**.

- **Image:** Canonical Ubuntu 24.04. Choose the aarch64 build for A1, or the standard build for AMD shapes.
- **Shape:** your choice from step 2.
- **Networking:** the public subnet from step 4, with a public IPv4 address.
- **SSH keys:** paste your public key.
- **Boot volume:** 100 GB leaves room for builds (Always Free includes 200 GB in total).

If the console says **Out of host capacity**, run the retry loop from this repository instead of clicking repeatedly:

```bash
OCI_SUBNET=<subnet ocid> SSH_PUBKEY=~/.ssh/id_ed25519.pub bash deploy/oracle/a1-retry.sh
```

It asks for 1 core and 6 GB by default (set `OCPUS` and `MEM_GB` to change that), tries every three minutes, backs off when rate-limited, and prints the instance id when it succeeds. Smaller requests tend to fit sooner. Instances on a Flex shape can be resized later.

When the instance is running, note its public IP and connect: `ssh ubuntu@<public ip>`.

## Step 6: prepare the server

From the repository root on your machine:

```bash
ssh ubuntu@<public ip> 'sudo bash -s' < deploy/oracle/provision.sh
```

[`provision.sh`](https://github.com/nirholas/three.ws/blob/main/deploy/oracle/provision.sh) installs Docker from Docker's own repository, turns on log rotation so logs cannot fill the disk, adds an 8 GB swap file for builds (`SWAP_GB` changes the size) and creates `/opt/three-ws`. It opens no web ports.

## Step 7: create the Cloudflare Tunnel

In the Cloudflare dashboard: **Zero Trust**, then **Networks**, then **Tunnels**, then **Create a tunnel**, then **Cloudflared**.

1. Name it, for example `my-site-origin`.
2. On the install screen, copy the **token**. It is the long string after `--token` in the commands shown. Save it to a file called `tunnel-token.txt` and keep it private: anyone with it can attach a server to your tunnel.
3. Under **Public hostnames**, add your domain (for example `example.com`) with service type **HTTP** and URL **`app:8080`**. That is the app container's name and port on the server's Docker network. Add `www` the same way if you use it.

Cloudflare creates the DNS records for you: proxied CNAMEs pointing at `<tunnel id>.cfargotunnel.com`.

## Step 8: deploy the app

Send the app's environment and the tunnel token to the server. Both are written root-only and never appear on a command line:

```bash
ssh ubuntu@<public ip> 'sudo install -m 600 /dev/stdin /opt/three-ws/app.env' < my-app.env
printf 'TUNNEL_TOKEN=%s\n' "$(cat tunnel-token.txt)" | ssh ubuntu@<public ip> 'sudo install -m 600 /dev/stdin /opt/three-ws/tunnel.env'
```

**For a fork of three.ws**, install the deploy script and run it for the commit you want live:

```bash
ssh ubuntu@<public ip> 'sudo install -m 700 /dev/stdin /opt/three-ws/up.sh' < deploy/oracle/up.sh
ssh ubuntu@<public ip> "sudo THREE_WS_REPO=https://github.com/<you>/three.ws THREE_WS_COMMIT=$(git rev-parse HEAD) bash /opt/three-ws/up.sh"
```

[`up.sh`](https://github.com/nirholas/three.ws/blob/main/deploy/oracle/up.sh) builds the commit in its own folder, starts the app container, waits for HTTP 200, then starts the tunnel connector.

**For any other app** that has a Docker image listening on port 8080:

```bash
ssh ubuntu@<public ip> 'sudo bash -s' <<'EOF'
docker network create web 2>/dev/null || true
docker run -d --name app --network web --restart unless-stopped \
  --env-file /opt/three-ws/app.env -p 127.0.0.1:8080:8080 <your image>
docker run -d --name cloudflared --network web --restart unless-stopped \
  --env-file /opt/three-ws/tunnel.env cloudflare/cloudflared:latest tunnel --no-autoupdate run
EOF
```

Publishing the app only on `127.0.0.1` lets you test it from the server itself while keeping it off the public internet.

## Step 9: check it works

On the server:

```bash
sudo docker ps                                    # app and cloudflared both "Up"
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/   # 200 (port 18080 for three.ws)
sudo docker logs cloudflared | grep -c 'Registered tunnel connection'   # 4 is normal
```

From anywhere: open your domain. The Cloudflare dashboard should show the tunnel as **Healthy**.

## Step 10: run it day to day

| Task | How |
| --- | --- |
| Deploy a new version | Run `up.sh` again with the new commit. It builds alongside the live release and switches only after the build succeeds. |
| Roll back | Run `up.sh` with the previous commit. A release that is already built switches in seconds. If a new release fails its health check, `up.sh` starts the previous one again by itself. |
| Logs | `sudo docker logs --tail 100 app` |
| Restart | `sudo docker restart app` |
| Reboots | Nothing to do: Docker starts on boot and brings both containers back. |
| Backups | Back up whatever holds your data. For the server itself, Oracle can schedule boot volume backups (Block Storage, then Boot Volumes, then Backups), and Always Free includes a few. |
| Uptime | Point a free external monitor at your homepage, or curl it from a cron job on another machine, and alert on anything that isn't 200. |

## Step 11: harden it

- Restrict ssh to your own IP in the security list.
- Keep `app.env` and `tunnel.env` at mode 600 and never commit them. If a tunnel token leaks, rotate it in the Cloudflare dashboard and update `tunnel.env`.
- Ubuntu installs security updates automatically through `unattended-upgrades`. Reboot now and then so kernel updates take effect; the containers come back on their own.
- Run one origin per tunnel. Two servers on one tunnel split traffic between them, which breaks anything the app keeps in memory.

---

## Troubleshooting

| You see | It means | Fix |
| --- | --- | --- |
| `Out of host capacity` when launching | The region has no free Ampere capacity right now | Run `deploy/oracle/a1-retry.sh`, request a smaller size, upgrade to Pay As You Go, or use a paid AMD shape |
| `Too many requests for the tenant` | Launch calls are being rate-limited | Run only one retry loop per account, and wait longer between attempts |
| Cloudflare error **1033** or **530** | The tunnel has no healthy connector | `sudo docker ps` on the server; start `cloudflared` again, or run `up.sh` |
| Cloudflare error **1027** (429) | A Free-plan Worker on the route hit its daily limit | Remove the Worker route, or move to Workers Paid |
| Cloudflare error **502** | The tunnel works but the app does not answer | Check `sudo docker logs app`, and that the public hostname points at `app:8080` |
| `ssh` times out | Port 22 is blocked | Check the subnet's security list allows your IP on port 22 |
| The build is killed partway | Out of memory | Add swap (`SWAP_GB=16` with `provision.sh`) or use a bigger shape |

## Checklist

- [ ] Home region chosen deliberately
- [ ] Budget alert set, and Pay As You Go if you want better capacity odds
- [ ] Server launched, ssh works, and only port 22 is open
- [ ] `provision.sh` run
- [ ] Tunnel created, public hostname points at `app:8080`
- [ ] `app.env` and `tunnel.env` on the server at mode 600
- [ ] App deployed; `docker ps` shows `app` and `cloudflared` up
- [ ] Site loads on your domain, and the tunnel shows Healthy
- [ ] An external uptime check is watching it
