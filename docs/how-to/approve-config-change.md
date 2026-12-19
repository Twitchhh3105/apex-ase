# How to Approve Protected Configuration Changes

Protected files (harness configs, `.apex/` except `state/`, git hooks, `skills-lock.json`, CI workflows, locked tests, and `.apex/approvers` itself) are guarded by `protect-config`. Agents cannot modify or bypass them.

A human maintainer approves changes to protected configuration by creating a **signed Git commit** (SSH or GPG) using a key registered in `.apex/approvers`. No environment variable or bypass flag is accepted.

## 1. Generate an SSH Signing Key

On macOS, Linux, or Windows (PowerShell with OpenSSH):

```sh
ssh-keygen -t ed25519 -C "you@example.com" -f ~/.ssh/apex-signing-key
```

This creates:
- Private key: `~/.ssh/apex-signing-key` (never share or commit this file)
- Public key: `~/.ssh/apex-signing-key.pub`

## 2. Register Your Public Key in `.apex/approvers`

`.apex/approvers` uses OpenSSH `allowed_signers` format (one key per line). Append your email and public key content:

```text
you@example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... you@example.com
```

For GPG signing keys, add the full 40-character uppercase fingerprint prefixed with `gpg:`:

```text
gpg:0123456789ABCDEF0123456789ABCDEF01234567
```

Commit the initial `.apex/approvers` entry manually when bootstrapping a repository. On pull requests, CI always verifies signatures against `.apex/approvers` from the base branch so an untrusted commit cannot add its own key and approve itself.

## 3. Configure Git to Sign Commits with SSH

```sh
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/apex-signing-key.pub
git config --global commit.gpgsign true
```

On Windows, use the full path to the `.pub` file (for example `C:/Users/<name>/.ssh/apex-signing-key.pub`).

## 4. Commit and Verify

Stage your reviewed configuration changes and commit normally:

```sh
git add .apex .claude .agents .github/workflows/apex-guard.yml skills-lock.json
git commit -m "chore: update apex configuration"
git verify-commit HEAD
```

- At the **Git** layer (`pre-commit`), `apex-guard` checks that `commit.gpgsign` is `true` and `user.signingkey` matches a key in `.apex/approvers`.
- At **pre-push** and **CI**, `apex-guard` cryptographically verifies every commit touching protected paths against the base branch's `.apex/approvers`.
