// Parts that are the same in more than one guide.

// The start of step 1. what: 'these four files'. workflow: the file with the branches to change.
export function AddFiles({ what, workflow }: { what: string; workflow: string }) {
  return (
    <p>
      Put {what} in your repository on a new branch, and open a pull request. Merge it after step 2: the publish workflow can run as soon as it is on
      your default branch. If that branch is not <code>main</code> or <code>master</code>, write its name in <code>branches</code> in <code>{workflow}</code>.
    </p>
  );
}

// The end of step 2.
export function MergeNow() {
  return <p>All set? Merge the pull request from step 1.</p>;
}

// Items for the list of steps on GitHub, after the environment is made.
export function BranchRule() {
  return (
    <>
      <li>Under <strong>Deployment branches and tags</strong>, pick <strong>Selected branches and tags</strong>. Click <strong>Add deployment branch or tag rule</strong>, pick <strong>Branch</strong>, type the name of your default branch, and click <strong>Add rule</strong>.</li>
      <li>If you want, select <strong>Required reviewers</strong>, add people and click <strong>Save protection rules</strong>. Then each release waits until one of them approves it.</li>
    </>
  );
}

// Under that list: why, and who has it.
export function WhyBranchRule() {
  return (
    <p>
      The branch rule is what keeps others out: without it, anyone who can push a branch can change the workflow there and publish from it. Whoever can push to
      your default branch can still publish. If that is too many people, add
      a <a href="https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets">ruleset</a> for that
      branch that asks for a pull request. All of this works in public repositories. Private ones need GitHub Pro, Team or Enterprise for environments, the branch
      rule and rulesets, and Enterprise for required reviewers. <a href="https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments">GitHub docs</a>
    </p>
  );
}
