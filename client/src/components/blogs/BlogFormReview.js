import React, { Component } from 'react';
import { connect } from 'react-redux';
import { withRouter } from 'react-router-dom';
import formFields from './formFields';
import * as actions from '../../actions';

class BlogFormReview extends Component {
  constructor(props) {
    super(props);
    this.onSubmit = this.onSubmit.bind(this);
  }

  onSubmit(event) {
    event.preventDefault();
    const { submitBlog, history, formValues } = this.props;
    submitBlog(formValues, history);
  }

  renderFields() {
    const { formValues } = this.props;

    return formFields.map(({ name, label }) => (
      <div key={name}>
        <label>{label}</label>
        <div>{formValues[name]}</div>
      </div>
    ));
  }

  renderButtons() {
    const { onCancel } = this.props;

    return (
      <div>
        <button
          type="button"
          className="yellow darken-3 white-text btn-flat"
          onClick={onCancel}
        >
          Back
        </button>
        <button type="submit" className="green btn-flat right white-text">
          Save Blog
          <i className="material-icons right">email</i>
        </button>
      </div>
    );
  }

  render() {
    return (
      <form onSubmit={this.onSubmit}>
        <h5>Please confirm your entries</h5>
        {this.renderFields()}
        {this.renderButtons()}
      </form>
    );
  }
}

function mapStateToProps(state) {
  return {
    formValues: (state.form.blogForm && state.form.blogForm.values) || {}
  };
}

export default connect(mapStateToProps, actions)(withRouter(BlogFormReview));
